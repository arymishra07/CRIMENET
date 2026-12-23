"""
What a picture looks like, in 256 bits: whether each part of it is brighter than the part to its left.
Saving it again or making it smaller changes few of them. It does not see a crop or a turned page, and
it says nothing about who made the picture or whether it was changed.
"""
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from PIL import Image, ImageOps

from auth import verify_internal_key
from limits import open_image, read_upload

router = APIRouter()

SIDE = 16
SMALLEST = 128
# A step smaller than this is paper, sky or noise. With few real steps two pictures look alike by chance.
STEP = 2
FEWEST_STEPS = 96


def fingerprint_of(image: Image.Image):
    if min(image.size) < SMALLEST:
        return None
    small = ImageOps.exif_transpose(image).convert("RGBA")
    white = Image.new("RGBA", small.size, "white")
    grey = Image.alpha_composite(white, small).convert("L").resize((SIDE + 1, SIDE), Image.LANCZOS)
    pixels = list(grey.tobytes())
    steps = [pixels[row * (SIDE + 1) + x + 1] - pixels[row * (SIDE + 1) + x] for row in range(SIDE) for x in range(SIDE)]
    if sum(abs(step) >= STEP for step in steps) < FEWEST_STEPS:
        return None
    return f"{int(''.join('1' if step > 0 else '0' for step in steps), 2):064x}"


@router.post("/picture-fingerprint")
def picture_fingerprint(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    image = open_image(read_upload(file))
    try:
        return {"fingerprint": fingerprint_of(image)}
    except Exception:
        raise HTTPException(400, "Could not process image")
