"""The times a stored file carries inside it. Starts read_file_times.py for one file and passes on what it found."""
import hashlib
import json
import logging
import os
import subprocess
import tempfile

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

import limits
from auth import verify_internal_key
from signatures import run_python

logger = logging.getLogger(__name__)
router = APIRouter()

REFUSALS = {
    "PASSWORD": (422, "The file needs a password, so the times in it could not be read"),
    "UNREADABLE": (422, "The file is damaged or not what it seems, so the times in it could not be read"),
    "NO_READER": (415, "There is no reader for the times in this kind of file"),
}


@router.post("/file-times")
def file_times(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    contents = limits.read_upload(file)
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "original")
        with open(path, "wb") as out:
            out.write(contents)
        os.chmod(path, 0o400)
        try:
            result = run_python(["read_file_times.py", path, file.content_type or ""], limits.FILE_TIMES_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            raise HTTPException(504, "Reading the times in the file took too long")
    try:
        answer = json.loads(result.stdout)
    except ValueError:
        logger.error("Reading file times ended with code %s", result.returncode)
        raise HTTPException(500, "Reading the times in the file stopped before it had an answer")
    if "error" in answer:
        logger.warning("File times not read: %s", answer.get("kind", answer["error"]))
        status, detail = REFUSALS[answer["error"]]
        raise HTTPException(status, detail)
    return {"sha256": hashlib.sha256(contents).hexdigest(), **answer}
