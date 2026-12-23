"""
Older and open Office files: tables as rows, documents as text with the text of their pictures, and a PDF without its
password. Each file is opened by a process of its own (read_table.py, read_office.py) with a limit on memory and time.
"""
import hashlib
import json
import logging
import os
import subprocess
import tempfile
import time

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

import limits
from analyze_ops import analyze_image, decrypt_pdf
from auth import verify_internal_key
from signatures import run_python

logger = logging.getLogger(__name__)
router = APIRouter()

TABLE_REFUSALS = {
    "LOCKED": (422, "The table is locked with a password. Save it without a password and upload it again"),
    "DAMAGED": (422, "The table is damaged or not a correct file of its kind, so it could not be read"),
    "TOO_LARGE": (413, "The table has more rows, columns or sheets than can be taken in from one file"),
    "NO_TABLE": (422, "There is no table in this file"),
    "WORD": (422, "This is a text document, not a table"),
    "TEXT": (422, "This is plain text, not a table file"),
    "XLSB": (422, "This is an Excel binary file (.xlsb), which cannot be read. Save it as .xlsx and upload it again"),
}
TEXT_REFUSALS = {
    "LOCKED": (422, "The document is locked with a password. Save it without a password and upload it again"),
    "DAMAGED": (422, "The document is damaged or not a correct file of its kind, so it could not be read"),
    "TOO_LARGE": (413, "The document is larger inside than can be read"),
    "NOT_WORD": (422, "This is not a text document of a word processor"),
}
# A smaller picture is a line, a bullet or a logo.
SMALLEST_PICTURE = 60


def _ask(program: str, contents: bytes, folder: str, more: list, seconds: float, refusals: dict, late: str) -> tuple:
    """(what the reader says in its first line, the lines after it)."""
    path = os.path.join(folder, "original")
    with open(path, "wb") as out:
        out.write(contents)
    os.chmod(path, 0o400)
    try:
        result = run_python([program, path, *more], seconds)
    except subprocess.TimeoutExpired:
        raise HTTPException(504, late)
    first, _, rest = result.stdout.partition(b"\n")
    try:
        answer = json.loads(first)
    except ValueError:
        # Stopped by the system, most often for its memory: the file is the reason, and it stays the same next time.
        logger.error("%s ended with code %s", program, result.returncode)
        raise HTTPException(*refusals["DAMAGED"])
    if "error" in answer:
        logger.warning("%s refused a file: %s", program, answer.get("kind", answer["error"]))
        raise HTTPException(*refusals[answer["error"]])
    return answer, rest


@router.post("/table-rows")
def table_rows(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    contents = limits.read_upload(file)
    with tempfile.TemporaryDirectory() as folder:
        answer, rows = _ask("read_table.py", contents, folder, [], limits.TABLE_TIMEOUT_SECONDS, TABLE_REFUSALS, "Reading the table took too long")
    # Line by line, so that the server need not hold and read one long answer at a stretch.
    first = json.dumps({"sha256": hashlib.sha256(contents).hexdigest(), **answer}).encode()
    return Response(first + b"\n" + rows, media_type="application/x-ndjson")


def _picture_text(path: str, seen: set) -> dict:
    """What stands in one picture: its text, or the word for why there is none."""
    with open(path, "rb") as source:
        contents = source.read()
    mark = hashlib.sha256(contents).digest()
    if mark in seen:
        return {"state": "again"}
    seen.add(mark)
    try:
        if min(limits.open_image(contents).size) < SMALLEST_PICTURE:
            return {"state": "small"}
        page = analyze_image(contents)["pages"][0]
    except HTTPException as error:
        if error.status_code == 503:
            raise
        return {"state": "unread"}
    if page["pictureReading"] is None:
        return {"state": "unread"}
    return {"state": "read" if page["text"].strip() else "empty", "text": page["text"], "confidence": page["confidence"]}


@router.post("/office-text")
def office_text(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    contents = limits.read_upload(file)
    with tempfile.TemporaryDirectory() as folder:
        inside = os.path.join(folder, "pictures")
        os.mkdir(inside)
        answer, _ = _ask("read_office.py", contents, folder, [inside], limits.OFFICE_TIMEOUT_SECONDS, TEXT_REFUSALS, "Reading the document took too long")
        until, seen, pictures = time.monotonic() + limits.PICTURES_SECONDS, set(), []
        for number, name in enumerate(answer["pictures"], 1):
            tried = sum(1 for one in pictures if one["state"] in ("read", "empty", "unread"))
            late = tried >= limits.MAX_PICTURES_READ or time.monotonic() >= until
            pictures.append({"number": number, **({"state": "unread"} if late else _picture_text(os.path.join(inside, name), seen))})
    return {"sha256": hashlib.sha256(contents).hexdigest(), **answer, "beside": [{"label": label, "text": text} for label, text in answer["beside"]],
            "pictures": pictures}


@router.post("/unlock-pdf")
def unlock_pdf(file: UploadFile = File(...), password: str = Form(...), key: str = Depends(verify_internal_key)):
    contents = limits.read_upload(file)
    with tempfile.TemporaryDirectory() as folder:
        locked, opened = os.path.join(folder, "locked.pdf"), os.path.join(folder, "opened.pdf")
        with open(locked, "wb") as out:
            out.write(contents)
        decrypt_pdf(locked, opened, password)
        with open(opened, "rb") as source:
            return Response(source.read(), media_type="application/pdf")
