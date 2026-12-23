"""
How large a recording is read, and how much temporary disk that may take. FFmpeg has to jump back and forth in a file, so
a recording is copied to a local folder for the time of one request. All copies together stay under one limit.
"""
import errno
import os
import shutil
import threading
from contextlib import contextmanager

from fastapi import HTTPException

MB = 1024 * 1024


def setting(name: str, default: int) -> int:
    return int(os.environ.get(name) or default) * MB


MAX_MEDIA_BYTES = setting("MEDIA_MAX_MB", 10_240)
MAX_TEMP_BYTES = setting("MEDIA_TEMP_MB", 12_288)
KEPT_FREE_BYTES = 1024 * MB
SMALL_BYTES = 100 * MB     # not worth keeping a gigabyte free for
WAIT_SECONDS = 60

_changed = threading.Condition()
_taken = 0


@contextmanager
def room_for(size: int, folder: str):
    """Holds that much of the temporary disk. Waits a moment for other recordings, then says that it is busy."""
    global _taken
    if size > MAX_TEMP_BYTES:
        raise HTTPException(413, f"The recording is larger than the {MAX_TEMP_BYTES // MB} MB of temporary disk the media reader may use")
    with _changed:
        if not _changed.wait_for(lambda: _taken + size <= MAX_TEMP_BYTES, WAIT_SECONDS):
            raise HTTPException(503, "The media reader is busy with other large recordings. Try again later")
        if size > SMALL_BYTES and shutil.disk_usage(folder).free < size + KEPT_FREE_BYTES:
            raise HTTPException(503, "The media reader does not have enough temporary disk space for this recording")
        _taken += size
    try:
        yield
    except OSError as error:
        if error.errno == errno.ENOSPC:
            raise HTTPException(503, "The media reader does not have enough temporary disk space for this recording")
        raise
    finally:
        with _changed:
            _taken -= size
            _changed.notify_all()
