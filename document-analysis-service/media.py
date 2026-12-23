"""Video and audio evidence. Called only by the server, which has checked access and the virus scan."""
import base64
import hashlib
import io
import os
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field, model_validator

import limits
import media_copies as copies
import media_disk as disk
import media_pictures as pictures
import media_tools as tools
import render
from auth import verify_internal_key

router = APIRouter(dependencies=[Depends(verify_internal_key)])


class Stored(BaseModel):
    storageKey: str = Field(min_length=1)
    sha256: str | None = Field(None, pattern="^[0-9a-f]{64}$")


class Moment(Stored):
    watermarkText: str = Field(min_length=1)
    at: float | None = Field(None, ge=0, le=tools.MAX_SECONDS, allow_inf_nan=False)
    pts: int | None = None

    @model_validator(mode="after")
    def one_of_them(self):
        if (self.at is None) == (self.pts is None):
            raise ValueError("Give a time or a time stamp, not both")
        return self


class Part(Stored):
    start: float = Field(alias="from", ge=0, le=tools.MAX_SECONDS, allow_inf_nan=False)
    seconds: float = Field(gt=0, le=copies.MAX_SOUND_SECONDS, allow_inf_nan=False)


@contextmanager
def fetched(wanted: Stored, most: int = disk.MAX_MEDIA_BYTES):
    """
    The stored file in a folder of its own, gone afterwards, with its fingerprint. The stored one is only read. This
    copy is what every tool works on, so it is compared first: nothing reads bytes other than those received.
    """
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "recording")
        try:
            stored = render._s3_client().get_object(Bucket=render.S3_BUCKET, Key=wanted.storageKey)
        except Exception as error:
            raise render.store_failed(error, "The stored file could not be read")
        announced = stored.get("ContentLength", most)
        if announced > most:
            raise too_large(most)
        with disk.room_for(announced, folder):
            sha256 = copy(stored["Body"], path, announced, most)
            if wanted.sha256 and sha256 != wanted.sha256:
                raise render.other_bytes()
            os.chmod(path, 0o400)
            yield path, folder, sha256


def too_large(most: int) -> HTTPException:
    return HTTPException(413, f"The recording is larger than the {most // disk.MB} MB the media reader takes, so it was not read")


def copy(body, path: str, announced: int, most: int) -> str:
    """Never more than was announced: that much disk was set aside."""
    digest, size = hashlib.sha256(), 0
    with open(path, "wb") as file:
        while True:
            try:
                chunk = body.read(1024 * 1024)
            except Exception as error:
                raise render.store_failed(error, "The stored file could not be read")
            if not chunk:
                return digest.hexdigest()
            size += len(chunk)
            if size > min(announced, most):
                raise too_large(most)
            digest.update(chunk)
            file.write(chunk)


def png(image) -> bytes:
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


@router.post("/media/read")
def read(body: Stored):
    with fetched(body) as (path, folder, sha256):
        return {"sha256": sha256, **tools.describe(path, folder)}


@router.post("/media/pictures")
def make_pictures(body: Stored):
    """An overview, and for a video the fingerprints of frames spread over it."""
    with fetched(body) as (path, folder, sha256):
        recording = tools.Recording(path, folder, tools.READ_TIMEOUT)
        if recording.video:
            made = pictures.sample(recording)
        else:
            made = {"method": "WAVEFORM", "step": None, "partly": False, "frames": [], "overviewPts": [], "overview": pictures.wave(recording)}
        return {"sha256": sha256, "toolVersion": tools.tool_version(), **made, "overview": base64.b64encode(png(made["overview"])).decode()}


@router.post("/media/view")
def view(body: Moment):
    with fetched(body) as (path, folder, _):
        recording = tools.Recording(path, folder, tools.VIEW_TIMEOUT)
        if recording.video:
            picture, place = pictures.frame_at(recording, body.at, body.pts)
        elif body.at is None:
            raise HTTPException(400, "Sound has no frames. Give a time in seconds")
        else:
            picture, place = pictures.sound_at(recording, body.at)
    marked = render._overlay_watermark(picture.convert("RGBA"), body.watermarkText)
    names = {"pts": "X-Media-Pts", "seconds": "X-Media-Seconds", "previous": "X-Media-Previous", "next": "X-Media-Next"}
    headers = {names[key]: str(value) for key, value in place.items() if value is not None}
    return Response(png(marked), media_type="image/png", headers={"Cache-Control": "no-store", **headers})


@router.post("/media/sound")
def sound(body: Part):
    """A part of the sound for the reading of speech: WAV, 16 kHz, mono, 16 bit. 204: the recording has no sound at that place."""
    with fetched(body) as (path, folder, sha256):
        made = copies.sound_part(tools.Recording(path, folder, tools.READ_TIMEOUT), body.start, body.seconds)
        names = {"Cache-Control": "no-store", "X-Media-Sha256": sha256}
        if not made:
            return Response(status_code=204, headers=names)
        with open(made, "rb") as file:
            return Response(file.read(), media_type="audio/wav", headers=names)


@router.post("/media/play")
def play(body: Stored):
    """A copy every browser plays. It is sent as it is read from the disk, and the folder goes when the last byte has left."""
    held = fetched(body)
    path, folder, sha256 = held.__enter__()
    try:
        recording = tools.Recording(path, folder, tools.READ_TIMEOUT)
        # The copy lies beside the recording for a while, so it needs room as well.
        room = disk.room_for(min(os.path.getsize(path) + 64 * disk.MB, copies.MAX_PLAYED_BYTES), folder)
        with room:
            made = copies.playing_copy(recording)
        os.chmod(path, 0o600)
        os.truncate(path, 0)
        with open(made.path, "rb") as file:
            own = hashlib.file_digest(file, "sha256").hexdigest()
        headers = {
            "Cache-Control": "no-store", "Content-Length": str(os.path.getsize(made.path)), "X-Media-Sha256": sha256, "X-Copy-Sha256": own,
            "X-Copy-How": made.how, "X-Copy-Tool": f"FFmpeg {tools.tool_version()}"}
    except BaseException:
        held.__exit__(None, None, None)
        raise
    return StreamingResponse(sent(made.path, held), media_type=made.mime, headers=headers)


def sent(path: str, held) -> Iterator[bytes]:
    try:
        with open(path, "rb") as file:
            while chunk := file.read(1024 * 1024):
                yield chunk
    finally:
        held.__exit__(None, None, None)


@router.post("/media/fingerprint")
def fingerprint(body: Stored):
    """What a still picture is compared with video frames by."""
    with fetched(body, limits.MAX_UPLOAD_BYTES) as (path, _, sha256):
        with open(path, "rb") as file:
            image = limits.open_image(file.read())
        try:
            return {"sha256": sha256, **pictures.fingerprint_of_picture(image)}
        except Exception:
            raise HTTPException(422, "The picture is damaged and cannot be compared")
