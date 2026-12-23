"""Signature check of the stored original: starts signature_check.py for one file and passes on what it found."""
import json
import logging
import os
import subprocess
import sys
import tempfile

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile

import limits
from auth import verify_internal_key

logger = logging.getLogger(__name__)
router = APIRouter()

HERE = os.path.dirname(os.path.abspath(__file__))
REFUSALS = {
    "PASSWORD": (422, "The file needs a password, so its signatures could not be checked"),
    "DAMAGED": (422, "The file is damaged or not a correct PDF, so it is not known whether it is signed"),
    "LIMIT": (413, "The file is larger or more complicated inside than the signature check allows"),
    "TOO_MANY": (413, "The file has more signatures than the check allows"),
    "TRUST_DATA": (503, "The trust data folder is missing or holds a file that cannot be read"),
}


def run_python(arguments: list, timeout: float) -> subprocess.CompletedProcess:
    """A fresh process with none of this service's keys in its environment."""
    return subprocess.run(
        [sys.executable, *arguments], cwd=HERE, env={"PATH": os.environ.get("PATH", ""), "PYTHONDONTWRITEBYTECODE": "1"},
        stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)


@router.post("/pdf-signatures")
def pdf_signatures(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    contents = limits.read_upload(file)
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "original.pdf")
        with open(path, "wb") as out:
            out.write(contents)
        os.chmod(path, 0o400)
        try:
            result = run_python(
                ["signature_check.py", path, os.environ.get("SIGNATURE_TRUST_DIR", ""), str(limits.MAX_SIGNATURES)],
                limits.SIGNATURE_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            raise HTTPException(504, "The signature check took too long")
    try:
        answer = json.loads(result.stdout)
    except ValueError:
        logger.error("Signature check ended with code %s", result.returncode)
        raise HTTPException(500, "The signature check stopped before it had an answer")
    if "error" in answer:
        if "kind" in answer:
            logger.warning("Signature check refused a file: %s", answer["kind"])
        status, detail = REFUSALS[answer["error"]]
        raise HTTPException(status, detail)
    return answer
