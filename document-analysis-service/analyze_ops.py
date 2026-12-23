"""Text and tables from a PDF or a picture, within the limits of one request."""
import logging
import os
import subprocess
import tempfile
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import pdfplumber
from fastapi import HTTPException

import limits
from PIL import ImageOps

from drawing import draw_page
from garbled import fill_table, in_lines, is_garbled, languages_of, merge_words, missed_cells, text_of
from ocr import OCR_DPI, OCR_WORKERS, ONE_BLOCK, on_page, read_page, read_picture, read_words
from picture import page_count
from second_reading import NO_TEXT, UNCLEAR, compare_pages, file_reading, picture_reading
from slanted import lines_of, without_slanted
from turned import read_right_way, turn_boxes

logger = logging.getLogger(__name__)

# Table cells of one page that are read again on their own.
MAX_CELLS = 60


def decrypt_pdf(source: str, target: str, password: str) -> None:
    """The password goes to qpdf on standard input: a command line can be read by other processes."""
    if any(char in password for char in "\r\n\0"):
        raise HTTPException(400, "The PDF password contains characters that cannot be used")
    try:
        result = subprocess.run(
            ["qpdf", "--password-file=-", "--decrypt", source, target],
            input=(password + "\n").encode("utf-8"),
            capture_output=True,
            timeout=limits.QPDF_TIMEOUT_SECONDS,
        )
    except FileNotFoundError:
        raise HTTPException(503, "PDF decryption is not configured: qpdf is not installed")
    except subprocess.TimeoutExpired:
        raise HTTPException(504, "Decrypting the PDF took too long")
    # qpdf exits with 3 when it wrote the file but had warnings about it.
    if result.returncode not in (0, 3):
        raise HTTPException(422, "Could not decrypt the PDF: the password is wrong or the file is damaged")


def why_not_open(error: Exception) -> tuple:
    """(status, sentence) for a PDF that could not be opened. 423 says that a password would help."""
    if any(type(one).__name__ == "PDFPasswordIncorrect" for one in (error, error.__cause__, *error.args)):
        return 423, "The PDF is locked with a password"
    return 422, "Could not read the PDF: it is damaged, or locked in a way that a password does not open"


def _picture(page):
    return draw_page(page, OCR_DPI)


def _time_left(deadline: float) -> float:
    left = deadline - time.monotonic()
    if left <= 0:
        raise HTTPException(504, "Reading the PDF took too long")
    return min(limits.OCR_TIMEOUT_SECONDS, max(1, left))


def _read_scan(picture, cells: list, result: dict, deadline: float):
    read = read_right_way(picture, _time_left(deadline), read_page)
    if read.unreadable:
        return {"notCompared": UNCLEAR}
    # The ruled lines of the file are where they were, so they are no cells for text that had to be turned.
    reading = picture_reading(on_page(read.words), [] if read.turned else cells, read.text)
    return {"text": read.text or result["text"], "confidence": read.confidence, "words": _plain_words(reading["words"]), "pictureReading": reading,
            **_as_turned(result, read.turned)}


def _as_turned(page: dict, turn: int) -> dict:
    """A page is described as it is read, and says that and how it was turned."""
    if not turn:
        return {}
    width, height, file = page["width"], page["height"], page["fileReading"]
    return {"turned": turn, "rotation": (page["rotation"] + turn) % 360, **({} if turn == 180 else {"width": height, "height": width}),
            "fileReading": {**file, "words": turn_boxes(file["words"], turn, width, height)}}


def _read_cell(picture, cell: dict, languages, deadline: float) -> list:
    scale, inset = OCR_DPI / 72, 1  # the ruled line itself is left out
    box = [round(v * scale) for v in (cell["x0"] + inset, cell["top"] + inset, cell["x1"] - inset, cell["bottom"] - inset)]
    if box[2] - box[0] < 10 or box[3] - box[1] < 10:
        return []
    # Letters that touch the edge of a picture are often lost.
    piece = ImageOps.expand(picture.crop(box).convert("RGB"), border=20, fill="white")
    words, _ = read_words(piece, _time_left(deadline), languages, ONE_BLOCK)
    return on_page(words, (box[0] - 20) / scale, (box[1] - 20) / scale)


def _plain_words(words: list) -> list:
    return [{side: word[side] for side in ("text", "x0", "top", "x1", "bottom")} for word in words]


def _read_garbled(picture, table_rows: list, chars: list, layer_words: list, deadline: float) -> dict:
    languages = languages_of(chars)
    words, confidence = read_words(picture, _time_left(deadline), languages)
    read = on_page(words)
    # In a table the reader can pass over a whole row; the file shows that something is there.
    missed = [cell for rows in table_rows for cell in missed_cells(rows, read, chars)]
    for cell in missed[:MAX_CELLS]:
        read += _read_cell(picture, cell, languages, deadline)
    merged = merge_words(read, chars, layer_words)
    return {
        "text": text_of(merged), "tables": [fill_table(rows, merged) for rows in table_rows], "confidence": confidence,
        "words": _plain_words([word for line in in_lines(merged) for word in line]),
        # As it was read, before the file's own letters corrected it.
        "pictureReading": picture_reading(read, table_rows),
    }


def layout_of(page) -> dict:
    """The page as it is shown, after its rotation: size and boxes in points from its top left corner."""
    return {"width": round(float(page.width), 2), "height": round(float(page.height), 2), "rotation": page.rotation % 360}


def start_page(page, number: int, deadline: float, pool: ThreadPoolExecutor, cells: dict):
    """Reads what the file says at once, and leaves reading a picture to the pool. The PDF library
    is not safe to use from two threads, so everything taken from it is taken here."""
    garbled = is_garbled(page.chars)
    whole, slanted = page, []
    if not garbled:
        page, slanted = without_slanted(page)
    text = page.extract_text() or ""
    result = {"pageNumber": number, "text": "\n".join([text, *lines_of(slanted)]), "tables": [], "pageClass": "text", "confidence": None, "quality": {"dpi": OCR_DPI},
              **layout_of(page), "words": [], "pictureReading": None, "notCompared": None if text.strip() else NO_TEXT}
    found = page.find_tables()
    rows = cells[number] = [[row.cells for row in table.rows] for table in found]
    tables = [] if garbled else [table.extract() for table in found]
    result["fileReading"] = file_reading(page, rows, garbled, result["text"], tables, slanted)
    if garbled:
        # The class stays "scan": like a scan, this text was read from a picture and can hold mistakes.
        result["pageClass"] = "scan"
        return result, pool.submit(_read_garbled, _picture(whole), rows, page.chars, page.extract_words(), deadline)
    result["tables"] = tables
    if len(text.strip()) > 50:
        result["words"] = result["fileReading"]["words"]
        return result, None
    result["pageClass"] = "scan"
    return result, pool.submit(_read_scan, _picture(whole), rows, result, deadline)


def finish_page(result: dict, reading) -> dict:
    if reading is not None:
        result.update(reading.result())
    return result


def _read_pages(pdf, deadline: float, cells: dict) -> list:
    pages, waiting = [], deque()
    with ThreadPoolExecutor(OCR_WORKERS) as pool:
        try:
            for number, page in enumerate(pdf.pages, start=1):
                _time_left(deadline)
                waiting.append(start_page(page, number, deadline, pool, cells))
                page.close()
                # A long scan is not held in memory as pictures all at once.
                while len(waiting) > 2 * OCR_WORKERS:
                    pages.append(finish_page(*waiting.popleft()))
            while waiting:
                pages.append(finish_page(*waiting.popleft()))
        except BaseException:
            pool.shutdown(wait=False, cancel_futures=True)
            raise
    return pages


def analyze_pdf(contents: bytes, password) -> dict:
    started = time.monotonic()
    deadline = started + limits.ANALYZE_TIMEOUT_SECONDS
    cells = {}  # the boxes of ruled tables, by page
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "input.pdf")
        with open(path, "wb") as out:
            out.write(contents)
        if password:
            decrypted = os.path.join(folder, "decrypted.pdf")
            decrypt_pdf(path, decrypted, password)
            path = decrypted

        try:
            pdf = pdfplumber.open(path)
        except Exception as error:
            raise HTTPException(*why_not_open(error))

        try:
            with pdf:
                if len(pdf.pages) > limits.MAX_PDF_PAGES:
                    raise HTTPException(413, f"The PDF has more than {limits.MAX_PDF_PAGES} pages")
                pages = _read_pages(pdf, deadline, cells)
                compare_pages(pdf, pages, cells, started, _picture)
        except HTTPException:
            raise
        except Exception as error:
            # The message can quote the document, so only the kind of failure is logged.
            logger.error("PDF analysis failed: %s", type(error).__name__)
            raise HTTPException(500, "Could not analyze the PDF")
    return {"pages": pages, "totalPages": len(pages)}


def analyze_image(contents: bytes, number: int = 1) -> dict:
    """One page of a picture. A scanner may have put more into the file: `totalPages` says how many there are to ask for."""
    image = limits.open_image(contents)
    pages = page_count(image)
    if not 1 <= number <= pages:
        raise HTTPException(404, f"This file has {pages} pages. There is no page {number}.")
    try:
        if number > 1:
            image.seek(number - 1)
            limits.check_picture(*image.size)
        width, height = ImageOps.exif_transpose(image).size
        read = read_right_way(image, limits.OCR_TIMEOUT_SECONDS, read_picture)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "Could not process image")
    page = {
        "pageNumber": number,
        "text": read.text,
        "tables": [],
        "pageClass": "scan",
        "confidence": read.confidence,
        "quality": {},
        "width": width, "height": height, "rotation": 0,
        "words": _plain_words(read.words),
        "fileReading": {"text": "", "tables": [], "words": []},
        "pictureReading": None if read.unreadable else picture_reading(read.words, [], read.text),
        "notCompared": UNCLEAR if read.unreadable else NO_TEXT,
    }
    return {"pages": [{**page, **_as_turned(page, read.turned)}], "totalPages": pages}
