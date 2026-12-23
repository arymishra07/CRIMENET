"""Every kind of recording that is taken: known by its content and read with true times."""
import base64
import io
import os
import struct
import sys

import pytest
from PIL import Image

import media
import media_fixtures as fx
import media_kinds as kinds
from media_samples import RAW, SAMPLES, SCENES, SOUND, VIDEO, ask, sample, scene_of  # noqa: F401

pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="FFmpeg runs locked down by the Linux kernel only")


@pytest.mark.parametrize("name", [*SOUND, *VIDEO])
def test_every_kind_is_known_by_its_content_and_read(ask, name):
    answer = ask("read", sample(name))
    assert answer.status_code == 200, answer.json()
    report = answer.json()
    assert report["container"] == {**SOUND, **VIDEO}[name]
    assert 2.9 <= float(report["duration"]) <= 3.2
    assert report["problems"] == (["NO_OWN_TIMES"] if name in RAW else [])
    assert report["audio"] == ("ABSENT" if name in RAW else "PRESENT")
    if name in VIDEO:
        assert len(report["frameTimes"]) == report["tracks"][0]["frames"] and report["tracks"][0]["frames"] >= 16


@pytest.mark.parametrize("name", VIDEO)
def test_every_listed_moment_opens_its_own_picture(ask, name):
    """The drawing changes every half second, so a picture of another moment would show."""
    for at, number in ((0.1, 0), (0.7, 1), (1.3, 2), (2.8, 5)):
        answer = ask("view", sample(name), watermarkText="Asha Rao", at=at)
        assert answer.status_code == 200, (at, answer.json())
        assert abs(float(answer.headers["X-Media-Seconds"]) - at) < 0.5
        assert scene_of(Image.open(io.BytesIO(answer.content))) == number, at


@pytest.mark.parametrize("name", VIDEO)
@pytest.mark.parametrize("keys", [False, True], ids=["every second", "key frames"])
def test_the_overview_of_every_kind_has_true_times(ask, name, keys, monkeypatch):
    if keys:
        monkeypatch.setattr(media.tools, "MAX_DECODED_PIXELS", 1)
    times = ask("read", sample(name)).json()["frameTimes"]
    made = ask("pictures", sample(name))
    assert made.status_code == 200, made.json()
    made = made.json()
    assert made["method"] == ("KEY_FRAMES" if keys else "EVERY_SECOND") and made["partly"] is False
    assert made["frames"] and {f["pts"] for f in made["frames"]} <= set(times)
    sheet = Image.open(io.BytesIO(base64.b64decode(made["overview"])))
    assert sheet.width == 1280
    track = ask("read", sample(name)).json()["tracks"][0]
    over, under = (int(part) for part in track["timeBase"].split("/"))
    for number, pts in enumerate(made["overviewPts"]):
        x, y = number % 4 * 320, number // 4 * 240
        # The encoder may have changed the drawing a picture or two before or after the half second.
        seconds = (pts - times[0]) * over / under
        near = {min(5, int(max(0, seconds + shift) / 0.5)) for shift in (-0.13, 0, 0.13)}
        assert scene_of(sheet.crop((x, y + 24, x + 320, y + 240)), 24) in near, (number, seconds)


@pytest.mark.parametrize("name", SOUND)
def test_the_loudness_of_every_kind_is_drawn(ask, name):
    assert ask("pictures", sample(name)).json()["method"] == "WAVEFORM"
    assert ask("view", sample(name), watermarkText="Asha Rao", at=1.5).status_code == 200


def dav(first: int = 0) -> bytes:
    """What a camera recorder writes: six pictures, one in a second, each with the date and time of the recorder."""
    def block(kind: int, number: int, extra: bytes, body: bytes) -> bytes:
        date = (26 << 26) | (11 << 22) | (2 << 17) | (14 << 12) | (33 << 6) | (21 + number)
        length = 24 + len(extra) + len(body) + 8
        head = b"DHAV" + bytes([kind, 0, 1, 0]) + struct.pack("<IIIHBB", number, length, date, number * 1000 % 65535, len(extra), 0)
        return head + extra + body + b"dhav" + struct.pack("<I", length)
    size = bytes([0x80, 0, 160 // 8, 120 // 8])
    return b"".join(
        block(0xFD, first + number, size + bytes([0x81, 0, 3, 1]), fx._jpeg(scene).getvalue()) for number, scene in enumerate(SCENES))


def test_a_camera_recorder_file_gives_the_clock_of_the_recorder(ask):
    report = ask("read", dav()).json()
    assert report["container"] == "dav" and report["tracks"][0]["frames"] == 6
    assert report["clocks"] == [{"place": "file", "field": "recorder_clock", "value": "2026-11-02T14:33:21", "zone": None}]
    answer = ask("view", dav(), watermarkText="Asha Rao", at=3.2)
    assert answer.headers["X-Media-Seconds"] == "3.0" and scene_of(Image.open(io.BytesIO(answer.content))) == 3


def test_a_file_whose_clock_starts_late_counts_from_its_first_picture(ask):
    report = ask("read", sample("camera.ts")).json()
    assert float(report["start"]) > 40_000 and report["tracks"][0]["firstPts"] > 90_000 * 40_000


@pytest.mark.parametrize("name", ["avi.avi", "camera.ts", "mpeg.mpg", "mkv.mkv", "flv.flv", "wmv.wmv", "mp3.mp3", "voice-note.ogg", "webm.webm"])
def test_a_recording_that_broke_off_says_so_or_is_shorter(ask, name):
    data = sample(name)
    answer = ask("read", data[:len(data) * 6 // 10])
    assert answer.status_code in (200, 422), answer.json()
    if answer.status_code == 200:
        report = answer.json()
        assert float(report["duration"]) < 2.9, report


@pytest.mark.parametrize("name", [*SOUND, *VIDEO])
def test_noise_after_a_true_beginning_ends_with_a_reason(ask, name):
    data = sample(name)[:64] + os.urandom(20_000)
    for path, more in (("read", {}), ("pictures", {}), ("view", {"watermarkText": "x", "at": 1})):
        answer = ask(path, data, **more)
        assert answer.status_code in (200, 404, 422), (path, answer.json())


def test_a_last_piece_without_a_picture_does_not_make_the_recording_longer(ask):
    """Real files of a city's cameras end so: twelve bytes that hold no picture, shown some minutes later."""
    def stamp(mark: int, seconds: int) -> bytes:
        at = seconds * 90_000
        return bytes([mark | at >> 29 & 0x0E | 1, at >> 22 & 0xFF, at >> 14 & 0xFE | 1, at >> 7 & 0xFF, at << 1 & 0xFE | 1])
    piece = bytes([0x81, 0xC0, 10]) + stamp(0x30, 466) + stamp(0x10, 3) + b"\0\0\1\xb7" + bytes(8)
    whole = sample("mpeg.mpg")
    before, after = ask("read", whole).json(), ask("read", whole.removesuffix(b"\0\0\1\xb9") + b"\0\0\1\xe0" + struct.pack(">H", len(piece)) + piece).json()
    assert (after["duration"], after["tracks"][0]["frames"]) == (before["duration"], before["tracks"][0]["frames"])


def test_every_sample_is_covered():
    names = {name for name in os.listdir(SAMPLES) if not name.endswith(".py") and not name.startswith("__")}
    assert names == {*SOUND, *VIDEO}


@pytest.mark.parametrize("data", [
    b"\0\0\0\x18ftypheic" + bytes(40), b"\0\0\0\x18ftypavif" + bytes(40), b"RIFF\0\0\0\0WEBP" + bytes(40), b"%PDF-1.7\n" + bytes(40),
    b"\xff\xd8\xff\xe0" + bytes(40), b"\x89PNG\r\n\x1a\n" + bytes(40), b"PK\x03\x04" + bytes(40), b"BEGIN:VCARD\r\nVERSION:3.0\r\n"],
    ids=["heic", "avif", "webp", "pdf", "jpeg", "png", "zip", "contacts"])
def test_other_files_are_no_recordings(tmp_path, data):
    (tmp_path / "x").write_bytes(data)
    assert kinds.kind_of(str(tmp_path / "x")) is None
