"""
Two readings of each PDF page: the text the file holds, and the text read from the page's picture.
They are made apart from each other and given as they are. Nothing here decides which one is right.
"""
import logging
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

from fastapi import HTTPException
from PIL import ImageDraw
from pdfplumber.utils import extract_text, extract_words

import limits
from garbled import MIN_MISSED, broken_fonts, fill_table, in_lines, languages_of, missed_text, outside, text_of
from ocr import OCR_DPI, OCR_WORKERS, on_page, read_page, read_words, require_languages
from turned import READS_WELL, read_right_way

logger = logging.getLogger(__name__)

UNREADABLE = "\ufffd"
# Why a page has not been compared. "no_text": the file holds no text there, so there is only one reading.
TIME, FAILED, NO_READER, NO_TEXT = "time", "failed", "no_reader", "no_text"
# Nothing at all is known of the page: it is damaged, too large, or took too long.
NOT_READ = "not_read"
# There is something on the picture, but it is too dark, too blurred, or it is not certain which way up it is.
UNCLEAR = "unreadable"


def unread_page(number: int, size: dict = {}) -> dict:
    """A page that nobody could read. It keeps its place among the others, with a size where that is known."""
    return {"pageNumber": number, "text": "", "tables": [], "pageClass": "text", "confidence": None, "quality": {},
            "width": size.get("width", 0), "height": size.get("height", 0), "rotation": size.get("rotation", 0), "words": [],
            "fileReading": {"text": "", "tables": [], "words": []}, "pictureReading": None, "notCompared": NOT_READ}


def believable(chars: list) -> list:
    """The letters of the file. Those of a font with unreadable letters are marked: it may name the others wrongly."""
    broken = broken_fonts(chars)
    return [{**char, "text": UNREADABLE} if char.get("fontname") in broken else char for char in chars]


def _places(words: list, left: float, top: float) -> list:
    return [
        {"text": w["text"], "x0": round(w["x0"] - left, 2), "top": round(w["top"] - top, 2),
         "x1": round(w["x1"] - left, 2), "bottom": round(w["bottom"] - top, 2),
         **({"confidence": round(w["confidence"], 2)} if "confidence" in w else {})}
        for w in words
    ]


def file_reading(page, cells: list, garbled: bool, text: str, tables: list, slanted: list = ()) -> dict:
    left, top = page.bbox[0], page.bbox[1]
    if not garbled:
        return {"text": text, "tables": tables, "words": _places(page.extract_words(), left, top),
                **({"slanted": _places(slanted, left, top)} if slanted else {})}
    chars = believable(page.chars)
    words = extract_words(chars)
    return {"text": extract_text(chars), "tables": [fill_table(rows, words) for rows in cells], "words": _places(words, left, top)}


def picture_reading(words: list, cells: list, text: str = None) -> dict:
    return {
        "text": text_of(words) if text is None else text,
        "tables": [fill_table(rows, words) for rows in cells],
        "words": _places([word for line in in_lines(words) for word in line], 0, 0),
    }


def _lies_upside_down(picture, read: list, layer: list, until: float) -> bool:
    """Whether the picture holds more than the file's text, and that part is upside down."""
    beside = outside(layer, read)
    left = until - time.monotonic()
    if left <= 0 or len(beside) < MIN_MISSED or sum(word["confidence"] for word in beside) >= READS_WELL * len(beside):
        return False
    rest = picture.convert("RGB")
    draw = ImageDraw.Draw(rest)
    for word in layer:
        draw.rectangle([word[side] * OCR_DPI / 72 + more for side, more in (("x0", -4), ("top", -4), ("x1", 4), ("bottom", 4))], fill="white")
    try:
        return read_right_way(rest, left, read_page).turned == 180
    except HTTPException:
        return False


def _read(picture, chars_languages, cells: list, layer: list, until: float):
    left = until - time.monotonic()
    if left <= 0:
        return None, TIME
    try:
        words, confidence = read_words(picture, min(limits.COMPARE_PAGE_SECONDS, left), chars_languages)
    except HTTPException as error:
        return None, {504: TIME, 503: NO_READER}.get(error.status_code, FAILED)
    except Exception as error:
        logger.error("Reading a page's picture failed: %s", type(error).__name__)
        return None, FAILED
    read = on_page(words)
    if _lies_upside_down(picture, read, layer, until):
        return None, UNCLEAR
    return (picture_reading(read, cells), confidence), None


def finish_comparison(result: dict, done) -> None:
    """Adds what the picture says, from the reading that begin_comparison started."""
    reading, reason = done.result()
    result["notCompared"] = reason
    if reading is None:
        return
    result["pictureReading"], confidence = reading
    layer = result["fileReading"]["words"]
    missed = missed_text(_all_of(result["fileReading"]), result["pictureReading"]["words"])
    if missed:
        # A printed header over a scanned body: without the picture the body would be lost.
        lines = in_lines(layer + missed)
        result.update(pageClass="mixed", confidence=confidence, text=text_of(layer + missed),
                      words=_places([word for line in lines for word in line], 0, 0))
        for word in result["words"]:
            word.pop("confidence", None)


def _all_of(reading: dict) -> list:
    """All words the file has on the page, those of a stamp or watermark as well."""
    return reading["words"] + reading.get("slanted", [])


def _wants_comparison(result: dict) -> bool:
    return result["pictureReading"] is None and not result["notCompared"]


def _compare(page, result: dict, cells: dict, until: float, draw, pool):
    """The reading of the page's picture, left to the pool. None when the page cannot be drawn."""
    try:
        picture = draw(page)
    except Exception as error:
        logger.error("Drawing a page failed: %s", type(error).__name__)
        result["notCompared"] = FAILED
        return None
    # The PDF library is not safe in two threads, so only the finished picture goes to the pool.
    languages = languages_of([{"text": result["fileReading"]["text"]}])
    return pool.submit(_read, picture, languages, cells[result["pageNumber"]], _all_of(result["fileReading"]), until)


def begin_comparison(page, result: dict, cells: dict, until: float, draw, pool):
    """The same for one page on its own. None: there is nothing to wait for."""
    if not _wants_comparison(result):
        return None
    try:
        require_languages()
    except HTTPException:
        result["notCompared"] = NO_READER
        return None
    return _compare(page, result, cells, until, draw, pool)


def compare_pages(pdf, results: list, cells: dict, started: float, draw) -> None:
    """Reads the picture of every page whose text came from the file. When the time is up the rest is marked."""
    todo = [(page, result) for page, result in zip(pdf.pages, results) if _wants_comparison(result)]
    if not todo:
        return
    try:
        require_languages()
    except HTTPException:
        for _, result in todo:
            result["notCompared"] = NO_READER
        return

    until = started + limits.COMPARE_UNTIL_SECONDS
    waiting = deque()
    with ThreadPoolExecutor(OCR_WORKERS) as pool:
        for page, result in todo:
            if time.monotonic() >= until:
                result["notCompared"] = TIME
                continue
            reading = _compare(page, result, cells, until, draw, pool)
            if reading is None:
                continue
            waiting.append((result, reading))
            page.close()
            while len(waiting) > 2 * OCR_WORKERS:
                finish_comparison(*waiting.popleft())
        for one in waiting:
            finish_comparison(*one)
