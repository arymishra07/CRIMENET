"""The small recordings of `samples`, one of every kind, and what the tests ask about them."""
import io
import os

import numpy as np
import pytest
from PIL import Image

import media
import media_fixtures as fx

SAMPLES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "samples")
# Name of the file and the kind that is read. Each is three seconds long.
SOUND = {
    "mp3.mp3": "mp3", "aac.aac": "aac", "amr.amr": "amr", "amr-wide.amr": "amr", "voice-note.ogg": "ogg", "vorbis.ogg": "ogg",
    "flac.flac": "flac", "wma.wma": "asf", "aiff.aiff": "aiff", "caf.caf": "caf", "m4a.m4a": "m4a", "gsm.wav": "wav", "long.wav": "wav"}
VIDEO = {
    "mp4.mp4": "mp4", "h265.mp4": "mp4", "mov.mov": "mov", "3gp.3gp": "3gp", "mkv.mkv": "matroska", "webm.webm": "webm", "av1.webm": "webm",
    "avi.avi": "avi", "h264.avi": "avi", "wmv.wmv": "asf", "camera.ts": "mpegts", "camcorder.m2ts": "mpegts", "mpeg.mpg": "mpeg",
    "flv.flv": "flv", "ogv.ogv": "ogg", "raw.mpv": "raw mpeg", "raw.h264": "raw h264", "raw.h265": "raw h265"}
RAW = ("raw.mpv", "raw.h264", "raw.h265")
SCENES = [fx.scene(number, (160, 120)) for number in range(6)]


def sample(name: str) -> bytes:
    with open(os.path.join(SAMPLES, name), "rb") as file:
        return file.read()


@pytest.fixture
def ask(client, headers, monkeypatch):
    held = {}

    class Store:
        def get_object(self, Bucket, Key):
            return {"Body": io.BytesIO(held["data"])}

    monkeypatch.setattr(media.render, "_s3_client", lambda: Store())

    def send(path: str, data: bytes, **body):
        held["data"] = data
        return client.post(f"/media/{path}", headers=headers, json={"storageKey": "k", **body})
    return send


def scene_of(picture: Image.Image, below: int = 0) -> int:
    """Which of the six drawings it is. `below`: rows left out at the top of one drawn 240 high."""
    def small(image):
        return np.asarray(image.convert("L").resize((32, 24)), dtype=float)
    return int(np.argmin([np.abs(small(picture) - small(scene)).mean() for scene in (s.crop((0, below // 2, 160, 120)) for s in SCENES)]))


def tone_of(data: bytes) -> float:
    """The loudest frequency in 16 kHz mono sound."""
    sound = np.frombuffer(data, "<i2").astype(float)
    return float(np.argmax(np.abs(np.fft.rfft(sound * np.hanning(len(sound))))) * 16000 / len(sound))
