"""Sound for the reader of speech, and the copy that plays in a browser: the right words and pictures at the right moment."""
import hashlib
import io
import sys
import wave

import pytest
from PIL import Image

import media
import media_fixtures as fx
from media_samples import RAW, SOUND, VIDEO, ask, sample, scene_of, tone_of  # noqa: F401

pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="FFmpeg runs locked down by the Linux kernel only")


@pytest.mark.parametrize("name", [*SOUND, *(name for name in VIDEO if name not in RAW)])
def test_a_part_of_the_sound_has_the_right_words_at_the_right_time(ask, name):
    """The tone changes every half second, so sound of another moment would be heard."""
    for start, tone in ((0, 400), (1.0, 800), (2.0, 1200)):
        answer = ask("sound", sample(name), **{"from": start, "seconds": 0.5})
        assert answer.status_code == 200 and answer.headers["content-type"] == "audio/wav"
        with wave.open(io.BytesIO(answer.content)) as file:
            assert (file.getframerate(), file.getnchannels(), file.getsampwidth()) == (16000, 1, 2)
            assert 0.45 <= file.getnframes() / 16000 <= 0.6
            assert abs(tone_of(file.readframes(16000)) - tone) < 30, start
    assert ask("sound", sample(name), **{"from": 30, "seconds": 5}).status_code == 204


def test_parts_of_the_sound_add_up_to_the_whole(ask):
    data = sample("camera.ts")
    frames = []
    for start in (0, 1, 2):
        with wave.open(io.BytesIO(ask("sound", data, **{"from": start, "seconds": 1}).content)) as file:
            frames.append(file.getnframes())
    assert frames[:2] == [16000, 16000] and 15000 <= frames[2] <= 17000


@pytest.mark.parametrize("wanted", [{"from": -1, "seconds": 1}, {"from": 0, "seconds": 0}, {"from": 0, "seconds": 601}, {"seconds": 1}])
def test_a_part_that_makes_no_sense_is_refused(ask, wanted):
    assert ask("sound", sample("mp3.mp3"), **wanted).status_code == 422


def test_a_silent_video_has_no_sound(ask):
    answer = ask("sound", sample("raw.h264"), **{"from": 0, "seconds": 1})
    assert answer.status_code == 422 and "no sound" in answer.json()["detail"]


PASSED_ON = ("mp4.mp4", "mkv.mkv", "camera.ts", "camcorder.m2ts", "flv.flv")


@pytest.mark.parametrize("name", [*SOUND, *VIDEO])
def test_the_copy_that_plays_keeps_every_moment(ask, name):
    answer = ask("play", sample(name))
    assert answer.status_code == 200, answer.json()
    how, kind = answer.headers["X-Copy-How"], answer.headers["content-type"]
    expected = ("SOUND", "audio/mp4") if name in SOUND else ("PICTURES_AS_RECEIVED", "video/mp4") if name in PASSED_ON else ("REDUCED", "video/webm")
    assert (how, kind) == expected
    assert hashlib.sha256(answer.content).hexdigest() == answer.headers["X-Copy-Sha256"]
    assert int(answer.headers["Content-Length"]) == len(answer.content)
    report = ask("read", answer.content).json()
    assert 2.8 <= float(report["duration"]) <= 3.3 and report["problems"] == []
    if name not in RAW:
        for start, tone in ((0.05, 400), (2.05, 1200)):
            with wave.open(io.BytesIO(ask("sound", answer.content, **{"from": start, "seconds": 0.4}).content)) as file:
                assert abs(tone_of(file.readframes(16000)) - tone) < 30, start
    if name in VIDEO:
        assert report["tracks"][0]["codec"] in ("h264", "vp8")
        for at, number in ((0.2, 0), (1.3, 2), (2.8, 5)):
            view = ask("view", answer.content, watermarkText="x", at=at)
            assert scene_of(Image.open(io.BytesIO(view.content))) == number, at


def test_a_copy_is_made_smaller_but_keeps_its_shape(ask):
    wide = fx.mp4([fx.scene(1, (1920, 816))] * 3, [500] * 3)
    copy = ask("play", wide)
    track = ask("read", copy.content).json()["tracks"][0]
    assert (track["width"], track["height"]) == (960, 408)


def test_a_recording_that_is_too_long_for_a_copy_says_so(ask, monkeypatch):
    monkeypatch.setattr(media.copies, "MAX_DRAWN_PIXELS", 1000)
    answer = ask("play", sample("avi.avi"))
    assert answer.status_code == 413 and "opened as pictures" in answer.json()["detail"]
    assert ask("play", sample("mp4.mp4")).status_code == 200


def test_the_disk_is_free_again_after_a_copy(ask):
    ask("play", sample("avi.avi"))
    ask("play", sample("avi.avi")[:3000])
    assert media.disk._taken == 0
