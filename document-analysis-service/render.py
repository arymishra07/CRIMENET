"""
X2 — Document Render Module
Provides the /render endpoint: fetches an evidence file from S3/R2,
rasterizes the requested page to PNG at 150 DPI, overlays a dynamic
visible watermark tiled diagonally plus a corner stamp, returns PNG bytes.

Called only by the server (X-Internal-Service-Key auth). Never called
by the browser directly.

Dependencies: boto3, pdfplumber, Pillow (already in requirements.txt).
Sharp/node-canvas visible watermark is also acceptable but Python is
simpler since this service already has Pillow.
"""
import os
import io
import hashlib
import json
import boto3
import tempfile
import threading
import pdfplumber
from fastapi import APIRouter, HTTPException, Depends
from fastapi.responses import Response
from PIL import Image, ImageDraw, ImageFont

import limits
from auth import verify_internal_key
from drawing import draw_page
from picture import on_white, page_count, shown
from text_page import lines_of

router = APIRouter()

if not os.environ.get("INTERNAL_SERVICE_KEY"):
    # No built-in fallback: a guessable key would open the service to anyone on the network.
    raise RuntimeError("INTERNAL_SERVICE_KEY environment variable is required")
S3_ENDPOINT = os.environ.get("S3_ENDPOINT", "http://localhost:9000")
S3_ACCESS_KEY = os.environ.get("S3_ACCESS_KEY_ID", "dummy")
S3_SECRET_KEY = os.environ.get("S3_SECRET_ACCESS_KEY", "dummy")
S3_REGION = os.environ.get("S3_REGION", "auto")
S3_BUCKET = os.environ.get("S3_BUCKET", "crimenet-evidence")

RENDER_DPI = 150
RESTRICTED_DPI = 120  # Slightly lower for RESTRICTED to limit detail
WATERMARK_OPACITY = 60   # 0-255; ~24% visible at low opacity
WATERMARK_FONT_SIZE = 18
CROP_WIDTH = 360   # a face cut-out is shown at this width

_DRAWING = threading.BoundedSemaphore(4)


def _s3_client():
    return boto3.client(
        "s3",
        endpoint_url=S3_ENDPOINT,
        aws_access_key_id=S3_ACCESS_KEY,
        aws_secret_access_key=S3_SECRET_KEY,
        region_name=S3_REGION,
    )


def other_bytes() -> HTTPException:
    return HTTPException(409, "The stored file is not there, or it is not the one that was received")


def store_failed(error: Exception, detail: str) -> HTTPException:
    """The store also keeps a checksum, and its client refuses bytes that were changed on the disk."""
    code = getattr(error, "response", {}).get("Error", {}).get("Code")
    return other_bytes() if code == "NoSuchKey" or "Checksum" in type(error).__name__ else HTTPException(500, detail)


def _fetch_from_s3(storage_key: str) -> bytes:
    """Download an object from the configured S3/R2 bucket."""
    try:
        s3 = _s3_client()
        obj = s3.get_object(Bucket=S3_BUCKET, Key=storage_key)
        limits.check_bytes(obj.get("ContentLength", 0))
        return obj["Body"].read()
    except HTTPException:
        raise
    except Exception as e:
        raise store_failed(e, f"S3 fetch failed: {e}")


def _require_page(page: int, count: int) -> None:
    """Another page is never drawn in place of one the file does not have."""
    if not 1 <= page <= count:
        pages = "1 page" if count == 1 else f"{count} pages"
        raise HTTPException(status_code=404, detail=f"This file has {pages}. There is no page {page}.")


def _rasterize_page(file_bytes: bytes, mime_type: str, page: int, dpi: int) -> Image.Image:
    """Convert a page of a document to a PIL Image."""
    if mime_type == "application/pdf":
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp.write(file_bytes)
            tmp_path = tmp.name
        try:
            with pdfplumber.open(tmp_path) as pdf:
                _require_page(page, len(pdf.pages))
                return draw_page(pdf.pages[page - 1], dpi).convert("RGBA")
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
    elif mime_type in ("text/plain", "application/json"):
        text = lines_of(file_bytes, mime_type == "application/json", dpi)
        _require_page(page, text.pages)
        return text.draw(page)
    else:
        img = limits.open_image(file_bytes)
        _require_page(page, page_count(img))
        if page > 1:
            img.seek(page - 1)
            limits.check_picture(*img.size)
        return shown(img, dpi / RENDER_DPI)


def _crop_photo(file_bytes: bytes, box: list) -> Image.Image:
    """
    Cut one region out of a photograph, with a margin around it. The box is in the pixels of the
    picture as a viewer shows it, so the camera's rotation flag is applied first.
    """
    picture = limits.open_image(file_bytes)
    smaller = limits.shrunk_by(picture)
    img = on_white(picture)
    x1, y1, x2, y2 = [float(v) * smaller for v in box]
    pad = 0.35 * max(x2 - x1, y2 - y1)
    region = (
        max(0, int(x1 - pad)),
        max(0, int(y1 - pad)),
        min(img.width, int(x2 + pad)),
        min(img.height, int(y2 + pad)),
    )
    if region[2] <= region[0] or region[3] <= region[1]:
        raise HTTPException(status_code=400, detail="The crop box is outside the picture")
    face = img.crop(region)
    height = max(1, round(face.height * CROP_WIDTH / face.width))
    return face.resize((CROP_WIDTH, height), Image.LANCZOS)


def _font(size: int):
    try:
        return ImageFont.truetype("DejaVuSans.ttf", size)
    except OSError:
        return ImageFont.load_default(size)


def _overlay_watermark(img: Image.Image, watermark_text: str) -> Image.Image:
    """
    Tile the watermark diagonally across the image at low opacity,
    then add a corner stamp.
    """
    img = img.convert("RGB")
    w, h = img.size
    font = _font(WATERMARK_FONT_SIZE)
    left, top, right, bottom = font.getbbox(watermark_text)
    text_w, text_h = int(right - left), int(bottom - top)

    # Drawn and turned once, and then laid down again and again. The text's shape is the mask, so the opacity is applied
    # once, not squared.
    line = Image.new("L", (text_w + 10, text_h + 10), 0)
    ImageDraw.Draw(line).text((5, 5), watermark_text, fill=255, font=font)
    tile = line.rotate(-30, expand=True)
    shape = Image.new("L", (w, h), 0)
    for y in range(-h, h, text_h + 40):
        for x in range(-w, w, text_w + 60):
            if x + tile.width > 0 and y + tile.height > 0:
                shape.paste(WATERMARK_OPACITY, (x, y), tile)
    img.paste((255, 0, 0), (0, 0), shape)

    # Corner stamp (bottom-right, slightly more opaque)
    stamp = f"RESTRICTED COPY | {watermark_text.split(' | ')[0]}"
    small = _font(11)
    left, top, right, bottom = small.getbbox(stamp)
    ImageDraw.Draw(img, "RGBA").text((w - (right - left) - 8, h - (bottom - top) - 8), stamp, fill=(180, 0, 0, 120), font=small)
    return img


@router.post("/render")
def render_page(
    body: dict,
    _key: str = Depends(verify_internal_key),
):
    """
    Render a single page of an evidence file as a watermarked PNG.
    Body: { storageKey, sha256?, page, watermarkText, classification?, crop? }
    Returns: image/png bytes. 409 when the stored file is not the one with that SHA-256.
    """
    storage_key = body.get("storageKey")
    page = int(body.get("page", 1))
    watermark_text = body.get("watermarkText", "CLASSIFIED")
    classification = body.get("classification", "ROUTINE")
    crop = body.get("crop")

    if not storage_key:
        raise HTTPException(status_code=400, detail="storageKey is required")

    # Infer mime type from key extension
    lower_key = storage_key.lower()
    if lower_key.endswith(".pdf"):
        mime_type = "application/pdf"
    elif lower_key.endswith((".txt", ".csv")):
        mime_type = "text/plain"
    elif lower_key.endswith(".json"):
        mime_type = "application/json"
    else:
        mime_type = "image/jpeg"

    dpi = RESTRICTED_DPI if classification == "RESTRICTED" else RENDER_DPI
    file_bytes = _fetch_from_s3(storage_key)
    if body.get("sha256") and hashlib.sha256(file_bytes).hexdigest() != body["sha256"]:
        raise other_bytes()
    if crop and mime_type != "image/jpeg":
        raise HTTPException(status_code=400, detail="Only a photograph can be cropped")
    # Several officers may open large files at the same time; each takes memory for its picture.
    with _DRAWING:
        pil_img = _crop_photo(file_bytes, crop) if crop else _rasterize_page(file_bytes, mime_type, page, dpi)
        buf = io.BytesIO()
        # The smallest file would take ten times as long to make as to send.
        _overlay_watermark(pil_img, watermark_text).save(buf, format="PNG", compress_level=1)
    return Response(
        content=buf.getvalue(),
        media_type="image/png",
        headers={
            "Cache-Control": "no-store",
            "X-Watermark-Applied": "visible",
        },
    )
