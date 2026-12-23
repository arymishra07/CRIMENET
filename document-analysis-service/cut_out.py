"""
Cuts one field out of a page for the optional second reader (docs/implementation/M20.md). The cut-out carries no
watermark and never goes to a browser. It is refused when it would show a large part of the page.
"""
import hashlib
import io
import math

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from PIL import Image, ImageOps

import limits
import render
from auth import verify_internal_key

router = APIRouter()

CUT_DPI = 200
MOST_OF_A_PAGE = 0.35
LONGEST_EDGE = 2_000


def cut(picture: Image.Image, rect: list, scale: float) -> Image.Image:
    """`rect` is [x0, top, x1, bottom] in the page's own units; `scale` is pixels for one of them."""
    x0, top, x1, bottom = [float(value) * scale for value in rect]
    if not (math.isfinite(x0 + top + x1 + bottom) and x0 < x1 and top < bottom):
        raise HTTPException(400, "The place on the page is not a rectangle")
    line = min(bottom - top, 0.03 * picture.height)
    # A misread word may be longer than what was read of it, so more is shown at its sides than above it.
    box = (max(0, int(x0 - 2 * line)), max(0, int(top - 0.5 * line)),
           min(picture.width, math.ceil(x1 + 2 * line)), min(picture.height, math.ceil(bottom + 0.5 * line)))
    if box[2] <= box[0] or box[3] <= box[1]:
        raise HTTPException(400, "The place is outside the page")
    if (box[2] - box[0]) * (box[3] - box[1]) > MOST_OF_A_PAGE * picture.width * picture.height:
        raise HTTPException(413, "This field covers too much of the page to be cut out")
    piece = picture.crop(box).convert("L")
    piece.thumbnail((LONGEST_EDGE, LONGEST_EDGE))
    return piece


@router.post("/cut-out")
def cut_out(body: dict, _key: str = Depends(verify_internal_key)):
    """Body: { storageKey, sha256?, page, rect }. Returns image/png bytes. 409 when the stored file is not the one with that SHA-256."""
    key, page, rect = body.get("storageKey"), body.get("page"), body.get("rect")
    if not isinstance(key, str) or not isinstance(page, int) or not isinstance(rect, list) or len(rect) != 4:
        raise HTTPException(400, "storageKey, page and rect are required")
    data = render._fetch_from_s3(key)
    if body.get("sha256") and hashlib.sha256(data).hexdigest() != body["sha256"]:
        raise render.other_bytes()
    if key.lower().endswith(".pdf"):
        picture, scale = render._rasterize_page(data, "application/pdf", page, CUT_DPI), CUT_DPI / 72
    else:
        # Boxes on a photograph are in its own pixels, the way a viewer shows it.
        render._require_page(page, 1)
        picture, scale = ImageOps.exif_transpose(limits.open_image(data)), 1
    out = io.BytesIO()
    cut(picture, rect, scale).save(out, format="PNG")
    return Response(out.getvalue(), media_type="image/png", headers={"Cache-Control": "no-store"})
