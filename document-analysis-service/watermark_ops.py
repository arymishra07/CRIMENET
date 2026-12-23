"""
X2 — Invisible Watermark Module
Provides:
  POST /watermark/embed  — embed a hex payload into a PNG
  POST /watermark/trace  — decode and return candidate payload + confidence

Library: invisible-watermark (requirements.txt)

Encoding: DWT-DCT-SVD blending embeds 64 bits, the first 16 hex chars of the watermark ID.
(Plain DWT-DCT was rejected: it could not mark smooth or flat pictures.)

A copy is delivered only after the mark has been read back from it. When it cannot be, the
request is refused: an unmarked file is never returned as if it were marked. Pure white, black
or saturated areas clip the mark away, so the working copy is then given a slightly narrower
range of brightness.

Robustness: the mark survives lossless (PNG) copies. It is NOT reliable after JPEG
recompression and does not survive resizing. Treat it as corroborating evidence.
"""
import io

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from fastapi.responses import JSONResponse, Response
from PIL import Image, ImageOps

from auth import verify_internal_key
from limits import open_image, read_upload

router = APIRouter()

MARK_BYTES = 8
MARK_BITS = MARK_BYTES * 8
# Levels kept free at each end of the brightness range, tried in this order.
MARGINS = (0, 16, 24, 32)
# Rounding to whole pixel values can lose bits; embedding again over the result recovers them.
PASSES = 2


def _codec():
    """
    The library's DWT-DCT-SVD codec. It is used directly because the wrapper refuses pictures under
    256x256 pixels; reading the mark back is the test of whether a picture can carry it.
    """
    try:
        from imwatermark.dwtDctSvd import EmbedDwtDctSvd  # type: ignore
    except ImportError:
        raise HTTPException(503, "Watermarking is not configured: invisible-watermark is not installed")
    return EmbedDwtDctSvd


def _hex_to_bytes(hex_str: str) -> bytes:
    """The bytes to embed: the first 16 hex chars, padded with zeros."""
    try:
        mark = bytes.fromhex((hex_str + "0" * 16)[:16])
    except ValueError:
        mark = b""
    if len(mark) != MARK_BYTES or not hex_str:
        raise HTTPException(400, "payload must be a hex string")
    return mark


def _read_mark(codec, pixels: np.ndarray) -> bytes:
    bits = codec(watermarks=[], wmLen=MARK_BITS).decode(pixels)
    return np.packbits(bits).tobytes()


def _picture(contents: bytes) -> np.ndarray:
    image = open_image(contents)
    if getattr(image, "n_frames", 1) > 1:
        raise HTTPException(422, "A picture with several pages or frames cannot be marked")
    try:
        pixels = np.array(ImageOps.exif_transpose(image).convert("RGB"))
    except Exception:
        raise HTTPException(400, "Could not process image")
    # Each bit needs its own block of 8x8 pixels.
    if (pixels.shape[0] // 8) * (pixels.shape[1] // 8) < MARK_BITS:
        raise HTTPException(422, "The picture is too small to carry a watermark")
    return pixels


def _mark(codec, pixels: np.ndarray, mark: bytes) -> np.ndarray:
    bits = list(np.unpackbits(np.frombuffer(mark, dtype=np.uint8)))
    for margin in MARGINS:
        marked = pixels.copy()
        if margin:
            marked = np.rint(margin + pixels * ((255 - 2 * margin) / 255)).astype(np.uint8)
        for _ in range(PASSES):
            marked = codec(bits, wmLen=MARK_BITS).encode(marked.copy())
            if _read_mark(codec, marked) == mark:
                return marked
    raise HTTPException(422, "The watermark could not be applied to this picture")


@router.post("/watermark/embed")
def embed_watermark(
    file: UploadFile = File(...),
    payload: str = Form(...),
    _key: str = Depends(verify_internal_key),
):
    """
    Embed an invisible watermark payload into a picture.
    payload: hex string (up to 16 chars used; first 8 bytes of the watermarkId)
    Returns: PNG bytes with embedded mark, or an error when no mark could be applied.
    """
    codec = _codec()
    mark = _hex_to_bytes(payload)
    marked = _mark(codec, _picture(read_upload(file)), mark)

    buf = io.BytesIO()
    Image.fromarray(marked).save(buf, format="PNG")
    return Response(
        content=buf.getvalue(),
        media_type="image/png",
        headers={"X-Watermark-Applied": "dwtDct", "X-Watermark-Method": "dwtDctSvd",
                 "X-Watermark-Bits": str(MARK_BITS)},
    )


@router.post("/watermark/trace")
def trace_watermark(
    file: UploadFile = File(...),
    _key: str = Depends(verify_internal_key),
):
    """
    Attempt to decode the invisible watermark from an uploaded image.
    Returns: { payload: hex string | null, confidence: 0-1 }

    Every picture decodes to something; a payload means nothing until it matches a
    download receipt. Confidence is the share of non-zero bytes, not a probability.
    """
    codec = _codec()
    decoded = _read_mark(codec, _picture(read_upload(file)))
    confidence = round(sum(1 for b in decoded if b != 0) / len(decoded), 2)
    return JSONResponse({"payload": decoded.hex(), "confidence": confidence})
