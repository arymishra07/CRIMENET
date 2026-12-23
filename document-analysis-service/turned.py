"""
A scan can lie on its side or upside down. Read as it lies it gives letters that mean nothing, and the reader is only a
little less sure of them. So a picture that does not read well is turned, and a way up that reads clearly better is
taken. When it is not certain which way up it is, nothing is given at all.
The limits were found on invented pages (docs/implementation/M28b.md).
"""
import time
from dataclasses import dataclass, field

import numpy as np
import pytesseract
from fastapi import HTTPException
from PIL import Image

from ocr import upright_on_white

# Upright print reads with more certainty than this, print upside down never.
READS_WELL = 0.85
# Between the two: kept as it lies unless another way up reads better.
READS_FAIRLY = 0.75
CLEARLY_BETTER = 1.5
# Below this the reader is guessing.
CLEAR = 0.6
# What Tesseract says of the way up when it has only noise to go by stays below this.
SURE_OF_TURN = 3.0
# Clockwise.
TURNS = {90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180, 270: Image.Transpose.ROTATE_90}


@dataclass
class Read:
    text: str = ""
    confidence: float = None
    words: list = field(default_factory=list)
    # By how much the picture was turned to be read, clockwise. The boxes of the words belong to the turned picture.
    turned: int = 0
    # There is something on the picture, but nobody can say what.
    unreadable: bool = False


def weight(words: list) -> float:
    """How much of a picture reads as text that lies flat: the letters of all clear words."""
    return sum(w["confidence"] * len(w["text"]) for w in words
               if w["confidence"] >= CLEAR and sum(c.isalnum() for c in w["text"]) >= 2 and w["x1"] - w["x0"] >= 0.8 * (w["bottom"] - w["top"]))


def lies_flat(words: list) -> bool:
    long = [w for w in words if len(w["text"]) >= 3]
    return 2 * sum(w["x1"] - w["x0"] > w["bottom"] - w["top"] for w in long) >= len(long)


def is_blank(image: Image.Image) -> bool:
    """Bright paper without a mark as large as a word. Averaged over small squares, so that grain does not count."""
    small = np.asarray(image.convert("L").reduce(8), dtype=float)
    paper = np.median(small)
    return bool(paper >= 128 and (small < paper - 25).sum() < 60)


def _way_up(image: Image.Image, timeout: float):
    """What Tesseract makes of it, or None. It needs some fifty letters."""
    try:
        said = pytesseract.image_to_osd(image, config="--psm 0", output_type=pytesseract.Output.DICT, timeout=timeout)
    except (RuntimeError, OSError, KeyError, ValueError):
        return None
    return said["rotate"] % 360 if said["orientation_conf"] >= SURE_OF_TURN else None


def read_right_way(image: Image.Image, timeout: float, read_page) -> Read:
    """`read_page` is ocr.read_page: (picture, seconds) -> (text, confidence, words)."""
    until = time.monotonic() + timeout
    image = upright_on_white(image)

    def read(turn: int) -> Read:
        left = until - time.monotonic()
        if left <= 0:
            raise HTTPException(504, "Reading the page took too long")
        return Read(*read_page(image.transpose(TURNS[turn]) if turn else image, left), turned=turn)

    as_it_lies = read(0)
    if not as_it_lies.words:
        return as_it_lies if as_it_lies.text.strip() else Read(unreadable=not is_blank(image))
    flat = lies_flat(as_it_lies.words)
    if flat and as_it_lies.confidence >= READS_WELL:
        return as_it_lies

    own = weight(as_it_lies.words)
    said = _way_up(image, max(1, until - time.monotonic()))
    if said == 0 and flat and own:
        return as_it_lies
    others = sorted((read(turn) for turn in ([said] if said else TURNS)), key=lambda other: -weight(other.words))
    best, *rest = others
    if weight(best.words) > CLEARLY_BETTER * max(own, *(weight(other.words) for other in rest), 0):
        return best
    if flat and own and (own > CLEARLY_BETTER * weight(best.words) or as_it_lies.confidence >= READS_FAIRLY):
        return as_it_lies
    return Read(unreadable=True)


def turn_boxes(words: list, turn: int, width: float, height: float) -> list:
    """Boxes of a page of that size, as they lie once it is turned."""
    def turned(w):
        x0, top, x1, bottom = w["x0"], w["top"], w["x1"], w["bottom"]
        return {90: (height - bottom, x0, height - top, x1), 180: (width - x1, height - bottom, width - x0, height - top),
                270: (top, width - x1, bottom, width - x0)}[turn]
    return [{**w, **{side: round(value, 2) for side, value in zip(("x0", "top", "x1", "bottom"), turned(w))}} for w in words]
