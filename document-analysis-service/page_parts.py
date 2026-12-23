"""
Reads a long PDF some pages at a time. Each part is read by a process of its own (read_part.py), so that a page that
crashes or never ends costs that page only: it is marked as not read and the others go on. What is done when the
time of a part is up is handed over; the next part goes on from there.
"""
import hashlib
import json
import logging
import os
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from threading import BoundedSemaphore
from typing import Optional

from fastapi import HTTPException

import limits
from analyze_ops import decrypt_pdf
from second_reading import unread_page

logger = logging.getLogger(__name__)

HERE = os.path.dirname(os.path.abspath(__file__))
READER = os.path.join(HERE, "read_part.py")
# What the reading needs to know. Not among it: the keys of this service.
PASSED_ON = ("PATH", "HOME", "LANG", "OMP_THREAD_LIMIT", "OCR_LANGUAGES", "TESSDATA_PREFIX")
_places = BoundedSemaphore(limits.PARTS_AT_ONCE)


@dataclass
class Run:
    """What one process has told so far."""
    total: Optional[int] = None
    in_file: Optional[int] = None
    pages: dict = field(default_factory=dict)
    refused: Optional[list] = None
    # The page the PDF library is working on, and since when.
    busy_with: Optional[int] = None
    since: float = 0.0
    ended: bool = False

    def hear(self, line: str) -> None:
        said = json.loads(line)
        if "page" in said:
            self.pages[said["page"]["pageNumber"]] = said["page"]
        self.total = said.get("total", self.total)
        self.in_file = said.get("inFile", self.in_file)
        self.refused = said.get("refused", self.refused)
        self.ended = self.ended or "end" in said
        if "begin" in said:
            self.busy_with, self.since = said["begin"], time.monotonic()
        elif said.get("taken") == self.busy_with:
            self.busy_with = None


def _run(path: str, folder: str, numbers: list, seconds: float) -> Run:
    run, told = Run(since=time.monotonic()), os.path.join(folder, "told.jsonl")
    stop_at = time.monotonic() + seconds + limits.PAGE_SECONDS + limits.OCR_TIMEOUT_SECONDS
    open(told, "w").close()
    process = subprocess.Popen(
        [sys.executable, READER, path, told, json.dumps(numbers), str(seconds)], cwd=HERE, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        env={**{name: os.environ[name] for name in PASSED_ON if name in os.environ}, "PYTHONDONTWRITEBYTECODE": "1"})
    try:
        with open(told, encoding="utf-8") as lines:
            rest = ""
            while True:
                over = process.poll() is not None
                rest += lines.read()
                *whole, rest = rest.split("\n")
                for line in whole:
                    run.hear(line)
                if over:
                    return run
                now = time.monotonic()
                if now > stop_at or (now - run.since > limits.PAGE_SECONDS and (run.busy_with is not None or run.total is None)):
                    return run
                time.sleep(0.05)
    finally:
        if process.poll() is None:
            process.kill()
        process.wait()


def _read(path: str, folder: str, numbers: list) -> tuple:
    pages, total, in_file, until = {}, None, None, time.monotonic() + limits.PART_SECONDS
    while numbers:
        run = _run(path, folder, numbers, max(0.0, until - time.monotonic()))
        if run.refused:
            raise HTTPException(*run.refused)
        if run.total is None:
            raise HTTPException(500, "The reading of the PDF stopped before it was open")
        total, in_file = run.total, run.in_file
        pages.update(run.pages)
        numbers = [number for number in numbers if number <= total and number not in pages]
        if run.ended or not numbers:
            break
        # The process died or was stopped: the page it was at is the reason, or else the first one that is not there.
        blamed = run.busy_with if run.busy_with in numbers else numbers[0]
        logger.error("A page stopped the reading of a PDF part and is marked as not read")
        pages[blamed] = unread_page(blamed)
        numbers.remove(blamed)
        if time.monotonic() >= until:
            break
    return [pages[number] for number in sorted(pages)], total, in_file


def read_part(contents: bytes, password: Optional[str], first: int, last: int) -> dict:
    """The pages from `first` to `last` that could be dealt with in the time of one part, at least one. A page of
    them that is not in the answer has not been tried yet."""
    if not 1 <= first <= last < first + limits.PART_PAGES:
        raise HTTPException(400, f"A part has 1 to {limits.PART_PAGES} pages")
    if not _places.acquire(timeout=limits.PART_WAIT_SECONDS):
        raise HTTPException(503, "Other files are being read at the moment. Try again later")
    started = time.monotonic()
    try:
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "input.pdf")
            with open(path, "wb") as out:
                out.write(contents)
            if password:
                locked, path = path, os.path.join(folder, "decrypted.pdf")
                decrypt_pdf(locked, path, password)
            pages, total, in_file = _read(path, folder, list(range(first, last + 1)))
    finally:
        _places.release()
    if first > total:
        raise HTTPException(400, f"This file has {total} pages that are read. There is no page {first} among them")
    # Of a longer file only the first pages are read: totalPages are those, pagesInFile all.
    return {"pages": pages, "totalPages": total, "pagesInFile": in_file, "sha256": hashlib.sha256(contents).hexdigest(), "seconds": round(time.monotonic() - started, 1)}
