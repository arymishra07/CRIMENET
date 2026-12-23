"""
Reads the given pages of one PDF and writes each page down as soon as it is done. Started by page_parts.py:
    python read_part.py <pdf> <file for the answers> <page numbers as JSON> <seconds in which pages may be started>
Every line of the answers is one JSON object: total (and the pages in the file), begin, taken, page, refused or end.
"""
import json
import logging
import resource
import sys
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

import pdfplumber
from fastapi import HTTPException

import limits
from analyze_ops import finish_page, layout_of, start_page, why_not_open
from drawing import draw_page
from ocr import OCR_DPI, OCR_WORKERS
from second_reading import begin_comparison, finish_comparison, unread_page

logger = logging.getLogger(__name__)


class Refused(Exception):
    """Nothing of the file can be read now, whichever page is asked for."""


def _picture(page):
    return draw_page(page, OCR_DPI)


def _start(pdf, number: int, pool, cells: dict):
    """(page as far as it is read, the reading of its picture if there is one, what to do with that)."""
    page = pdf.pages[number - 1]
    size = {}
    try:
        size = layout_of(page)
        result, reading = start_page(page, number, time.monotonic() + limits.OCR_TIMEOUT_SECONDS, pool, cells)
        if reading is not None:
            return result, reading, finish_page
        reading = begin_comparison(page, result, cells, time.monotonic() + limits.COMPARE_PAGE_SECONDS, _picture, pool)
        return result, reading, finish_comparison
    except HTTPException as error:
        if error.status_code == 503:
            raise Refused(503, error.detail)
        logger.error("Page %s could not be read: %s", number, error.status_code)
    except Exception as error:
        # The message can quote the document, so only the kind of failure is logged.
        logger.error("Page %s could not be read: %s", number, type(error).__name__)
    finally:
        page.close()
    return unread_page(number, size), None, None


def _finished(result: dict, reading, finish) -> dict:
    try:
        finish(result, reading)
        return result
    except HTTPException as error:
        if error.status_code == 503:
            raise Refused(503, error.detail)
        logger.error("The picture of page %s could not be read: %s", result["pageNumber"], error.status_code)
    except Exception as error:
        logger.error("The picture of page %s could not be read: %s", result["pageNumber"], type(error).__name__)
    # What the file itself says of the page stays beside it.
    return {**unread_page(result["pageNumber"], result), "fileReading": result["fileReading"]}


def read(pdf, numbers: list, until: float, tell) -> None:
    cells, waiting = {}, {}
    with ThreadPoolExecutor(OCR_WORKERS) as pool:
        def collect(when) -> None:
            for reading in wait(waiting, return_when=when).done:
                result, finish = waiting.pop(reading)
                tell(page=_finished(result, reading, finish))

        try:
            for at, number in enumerate(numbers):
                if at > 0 and time.monotonic() >= until:
                    break
                tell(begin=number)
                result, reading, finish = _start(pdf, number, pool, cells)
                tell(taken=number)
                if reading is None:
                    tell(page=result)
                    continue
                waiting[reading] = (result, finish)
                # One picture for each worker: none waits in memory, and each has its whole time.
                while len(waiting) >= OCR_WORKERS:
                    collect(FIRST_COMPLETED)
            while waiting:
                collect(FIRST_COMPLETED)
        except BaseException:
            pool.shutdown(wait=False, cancel_futures=True)
            raise


def main(path: str, answers: str, numbers: list, seconds: float) -> None:
    until = time.monotonic() + seconds
    resource.setrlimit(resource.RLIMIT_AS, (limits.PART_MEMORY_BYTES, limits.PART_MEMORY_BYTES))
    logging.getLogger("pdfminer").setLevel(logging.ERROR)
    with open(answers, "a", encoding="utf-8") as out:
        def tell(**said) -> None:
            out.write(json.dumps(said) + "\n")
            out.flush()

        try:
            try:
                pdf = pdfplumber.open(path)
                total = len(pdf.pages)
            except Exception as error:
                raise Refused(*why_not_open(error))
            # Of a longer file the first pages are read; how many it really has is told with them.
            tell(total=min(total, limits.MAX_PDF_PAGES), inFile=total)
            with pdf:
                read(pdf, [number for number in numbers if number <= min(total, limits.MAX_PDF_PAGES)], until, tell)
            tell(end=True)
        except Refused as refusal:
            tell(refused=list(refusal.args))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), float(sys.argv[4]))
