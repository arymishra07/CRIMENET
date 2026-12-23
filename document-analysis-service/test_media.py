"""Video and audio: exact times, plain reasons for what cannot be read, and a reader that can reach nothing else."""
import base64
import io
import os
import subprocess
import sys
import tempfile

import pytest
from PIL import Image

import media
import media_disk as disk
import media_fixtures as fx
import media_pictures as pictures
import media_tools as tools

# The lock is a Linux one. In the service's image a missing FFmpeg is a failure, not a reason to skip.
pytestmark = pytest.mark.skipif(sys.platform != "linux", reason="FFmpeg runs locked down by the Linux kernel only")

SCENES = [fx.scene(number) for number in range(6)]
UNEVEN = [40, 40, 400, 100, 1500, 33]


@pytest.fixture
def store(monkeypatch):
    files = {}

    class Store:
        def get_object(self, Bucket, Key):
            return {"Body": io.BytesIO(files[Key])}

    monkeypatch.setattr(media.render, "_s3_client", lambda: Store())
    return files


@pytest.fixture
def ask(client, headers, store):
    def send(path: str, data: bytes, **body):
        store["k"] = data
        return client.post(f"/media/{path}", headers=headers, json={"storageKey": "k", **body})
    return send


def view(ask, data, **where):
    answer = ask("view", data, watermarkText="Asha Rao | test", **where)
    return answer, (Image.open(io.BytesIO(answer.content)) if answer.status_code == 200 else None)


def same_scene(picture, number: int) -> bool:
    """Compares the middle of the scene; the mark over it changes the colours a little."""
    difference = sum(abs(a - b) for a, b in zip(
        picture.convert("L").resize((32, 24)).tobytes(), SCENES[number].convert("L").resize((32, 24)).tobytes()))
    return difference / (32 * 24) < 25


def test_every_route_needs_the_key(client):
    for path in ("read", "pictures", "view", "fingerprint"):
        assert client.post(f"/media/{path}", json={"storageKey": "k"}).status_code == 401


def test_uneven_frames_keep_their_own_times(ask):
    report = ask("read", fx.mp4(SCENES, UNEVEN)).json()
    assert report["frameTimes"] == [0, 40, 80, 480, 580, 2080]
    video = report["tracks"][0]
    assert (video["timeBase"], video["frames"], video["variableRate"]) == ("1/1000", 6, True)
    assert (video["shortestGap"], video["longestGap"]) == (40, 1500)
    even = ask("read", fx.mp4(SCENES, [3003, 3003, 3004, 3003, 3003, 3003], scale=90000)).json()["tracks"][0]
    assert even["variableRate"] is False and even["timeBase"] == "1/90000"


def test_sound_is_present_or_absent(ask):
    assert ask("read", fx.mp4(SCENES, UNEVEN)).json()["audio"] == "ABSENT"
    report = ask("read", fx.mp4(SCENES, UNEVEN, sound=fx.tone(1))).json()
    assert report["audio"] == "PRESENT" and [t["kind"] for t in report["tracks"]] == ["video", "audio"]


def test_clocks_are_passed_on_raw_and_without_a_zone(ask):
    # 2026-11-02 14:33:21, as a camera set to its own local time would write it.
    seconds = 3_876_474_801
    clocks = ask("read", fx.mp4(SCENES, UNEVEN, created=seconds)).json()["clocks"]
    assert clocks[0] == {"place": "file", "field": "creation_time", "value": "2026-11-02T14:33:21", "zone": None}
    recorder = ask("read", fx.wav(1, origin=("2026-11-02", "14:33:21"))).json()
    assert {(c["field"], c["value"], c["zone"]) for c in recorder["clocks"]} >= {
        ("date", "2026-11-02", None), ("creation_time", "14:33:21", None)}
    assert ask("read", fx.mp4(SCENES, UNEVEN)).json()["clocks"] == []


def test_a_stated_zone_is_kept_and_notes_cannot_disguise_themselves():
    streams = {"streams": [], "format": {"tags": {"com.apple.quicktime.creationdate": "2026-11-02T20:03:21+0530\u202e", "title": "x"}}}
    assert tools.raw_clocks(streams) == [{
        "place": "file", "field": "com.apple.quicktime.creationdate", "value": "2026-11-02T20:03:21+0530", "zone": "+0530"}]


@pytest.mark.parametrize("data, words", [
    (b"", "not a recording"),
    (b"#EXTM3U\nfile:///etc/passwd\n", "not a recording"),
    (b"ffconcat version 1.0\nfile /etc/passwd\n", "not a recording"),
    (fx.mp4(SCENES, UNEVEN)[:20_000], "damaged"),
    (b"\0\0\0\x18ftypisom" + os.urandom(5000), "damaged"),
    (fx.mp4([], []), "damaged|neither a picture track"),
], ids=["empty", "playlist", "list of files", "cut off", "noise", "no tracks"])
def test_what_cannot_be_read_is_an_error_with_a_reason(ask, data, words):
    for path in ("read", "pictures"):
        answer = ask(path, data)
        assert answer.status_code == 422
        assert any(word in answer.json()["detail"] for word in words.split("|"))


def test_a_partly_readable_recording_says_so(ask):
    whole = fx.wav(3)
    assert ask("read", whole).json()["problems"] == []
    report = ask("read", whole[:20_000]).json()
    assert report["problems"] == ["PARTLY_UNREADABLE"] and float(report["duration"]) < 3
    broken = bytearray(fx.mp4(SCENES, [500] * 6))
    broken[200:5000] = bytes(4800)
    answer = ask("pictures", bytes(broken)).json()
    assert answer["partly"] is True and 500 in [f["pts"] for f in answer["frames"]]


def test_a_moment_opens_the_frame_on_show_then(ask):
    data = fx.mp4(SCENES, UNEVEN)
    answer, picture = view(ask, data, at=0.3)
    assert (answer.headers["X-Media-Pts"], answer.headers["X-Media-Previous"], answer.headers["X-Media-Next"]) == ("80", "40", "480")
    assert same_scene(picture, 2) and not same_scene(picture, 3)
    answer, picture = view(ask, data, pts=480)
    assert answer.headers["X-Media-Seconds"] == "0.48" and same_scene(picture, 3)
    last, picture = view(ask, data, at=2.1)
    assert "X-Media-Next" not in last.headers and same_scene(picture, 5)


def test_a_moment_outside_the_recording_is_refused(ask):
    late, _ = view(ask, fx.mp4(SCENES, [500] * 6, start=700), at=0.2)
    assert late.status_code == 404 and "first picture" in late.json()["detail"] and "0:00:00.700" in late.json()["detail"]
    beyond, _ = view(ask, fx.mp4(SCENES, [500] * 6), at=60)
    assert beyond.status_code == 404 and "ends at 0:00:03.000" in beyond.json()["detail"]
    unknown, _ = view(ask, fx.mp4(SCENES, [500] * 6), pts=501)
    assert unknown.status_code == 404
    assert view(ask, fx.mp4(SCENES, UNEVEN))[0].status_code == 422  # neither a time nor a time stamp


def test_sound_is_shown_around_a_moment(ask):
    answer, picture = view(ask, fx.wav(30), at=12.5)
    assert answer.headers["X-Media-Seconds"] == "12.5" and picture.size == (1200, 240)
    assert view(ask, fx.wav(3), at=4)[0].status_code == 404
    made = ask("pictures", fx.wav(3)).json()
    assert made["method"] == "WAVEFORM" and made["frames"] == []
    assert Image.open(io.BytesIO(base64.b64decode(made["overview"]))).size == (1200, 240)


def test_the_overview_and_the_compared_frames_name_their_times(ask):
    made = ask("pictures", fx.mp4(SCENES * 5, [500] * 30)).json()
    assert made["method"] == "EVERY_SECOND"
    assert [f["pts"] for f in made["frames"]] == list(range(0, 15000, 1000))
    assert made["overviewPts"] == list(range(0, 15000, 2000))
    assert all(len(f["hash"]) == 64 for f in made["frames"])


def test_a_long_recording_is_compared_by_key_frames(ask, monkeypatch):
    monkeypatch.setattr(tools, "MAX_DECODED_PIXELS", 1)
    assert ask("pictures", fx.mp4(SCENES, [1000] * 6)).json()["method"] == "KEY_FRAMES"


def distance(a: dict, b: dict) -> int:
    return (int(a["hash"], 16) ^ int(b["hash"], 16)).bit_count()


def test_a_saved_copy_of_a_frame_is_close_and_another_scene_with_the_same_logo_is_not():
    of = pictures.fingerprint_of_picture
    frame = fx.scene(1, logo=True)
    copy = io.BytesIO()
    frame.resize((480, 360)).save(copy, "JPEG", quality=40)
    assert distance(of(frame), of(Image.open(copy))) <= 31
    barred = Image.new("RGB", (320, 400), "black")
    barred.paste(frame, (0, 80))
    assert distance(of(frame), of(barred)) <= 31
    others = [distance(of(frame), of(fx.scene(number, logo=True))) for number in range(2, 12)]
    assert min(others) > 31


@pytest.mark.parametrize("background", ["navy", "white", "black"])
def test_a_title_card_has_too_little_in_it(background):
    assert pictures.fingerprint_of_picture(fx.title_card(background))["detail"] < 10
    assert pictures.fingerprint_of_picture(fx.scene(3))["detail"] >= 10


# --- the lock --------------------------------------------------------------

@pytest.fixture
def folder():
    # Not pytest's own folder: another user of the image cannot be asked to read it.
    with tempfile.TemporaryDirectory() as name:
        yield name


def saved(folder, data, name="recording"):
    path = os.path.join(folder, name)
    with open(path, "wb") as file:
        file.write(data)
    return path


def test_a_video_that_points_to_another_file_does_not_open_it(ask, folder):
    """The pictures are said to be in another file. Told to follow, FFmpeg opens it; behind the lock it cannot."""
    secret = saved(folder, fx.mp4([SCENES[5]] * 6, [500] * 6), "secret.mp4")
    trap = fx.mp4([SCENES[0]] * 6, [500] * 6, reference=fx.another_file(secret))
    path = saved(folder, trap)
    follow = ["-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "1", "-use_absolute_path", "1"]
    plain = [f"{tools.FFMPEG_DIR}/ffmpeg", "-v", "verbose", *follow, "-i", path, "-map", "0:v", "-frames:v", "1", "-f", "framecrc", "-"]
    opened = subprocess.run(plain, capture_output=True, timeout=30)
    assert b"secret.mp4' for reading" in opened.stderr and b"error opening alias" not in opened.stderr

    answer, picture = view(ask, trap, at=0)
    assert answer.status_code == 422 or same_scene(picture, 0)
    with open(os.path.join(folder, "log"), "wb") as log:
        script = os.path.join(tools.HERE, "media_sandbox.py")
        out = os.path.join(folder, "out")
        os.mkdir(out)
        subprocess.run([sys.executable, "-I", script, "30", "1000000", path, out, *plain], stdout=log, stderr=log, timeout=30)
    with open(os.path.join(folder, "log"), "rb") as log:
        text = log.read()
    assert b"error opening alias" in text


@pytest.mark.parametrize("target", ["/etc/passwd", "http://127.0.0.1:9/x", "concat:/etc/passwd", "data:text/plain,x"])
def test_the_reader_opens_nothing_but_the_recording(folder, target):
    path = saved(folder, fx.wav(1))
    with pytest.raises(tools.HTTPException):
        tools.run("ffmpeg", ["-protocol_whitelist", "file", "-f", "wav", "-i", target, "-f", "framecrc", "-"], path, folder, 20)


LOCKED = """
import os, socket, sys
sys.path.insert(0, {here!r})
import media_sandbox as box
box.lock_down(5, 1000, {{{path!r}: box.READ_FILE, {out!r}: box.WRITE_FILE | box.MAKE_FILE | box.READ_DIR}})
def tried(what):
    try:
        what()
        return "done"
    except OSError as error:
        return type(error).__name__
print([tried(what) for what in (
    lambda: open({path!r}).close(), lambda: open({out!r} + "/x", "w").close(), socket.socket,
    lambda: socket.socket(socket.AF_UNIX), lambda: open("/proc/%d/environ" % os.getppid()), lambda: open("/etc/passwd"),
    lambda: open({path!r}, "a"), lambda: os.execv("/bin/true", ["true"]))])
"""


def test_the_kernel_refuses_everything_else(folder):
    path, out = saved(folder, b"x"), os.path.join(folder, "out")
    os.mkdir(out)
    code = LOCKED.format(here=tools.HERE, path=path, out=out)
    answer = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=20)
    assert answer.stdout.strip() == str(["done", "done"] + ["PermissionError"] * 6), answer.stderr


def test_nothing_is_started_without_the_lock(ask, monkeypatch):
    real = subprocess.run
    monkeypatch.setattr(tools.subprocess, "run", lambda command, **more: real(["sh", "-c", "exit 97"], **more))
    answer = ask("read", fx.wav(1))
    assert answer.status_code == 503 and "lock it down" in answer.json()["detail"]


def test_limits_on_time_size_length_and_tracks(ask, monkeypatch):
    with monkeypatch.context() as limited:
        limited.setattr(tools, "READ_TIMEOUT", 0.001)
        assert ask("read", fx.wav(1)).status_code == 504
    for name, data, words in (
        ("MAX_SECONDS", fx.wav(2), "longer than"), ("MAX_FRAMES", fx.mp4(SCENES, UNEVEN), "pictures"),
        ("MAX_TRACKS", fx.mp4(SCENES, UNEVEN, sound=fx.tone(1)), "tracks")):
        with monkeypatch.context() as limited:
            limited.setattr(tools, name, 1)
            answer = ask("read", data)
            assert answer.status_code == 413 and words in answer.json()["detail"]
    with monkeypatch.context() as limited:
        limited.setattr(tools, "MAX_PIXELS", 100)
        assert ask("pictures", fx.mp4(SCENES, UNEVEN)).status_code == 413
    with monkeypatch.context() as limited:
        limited.setattr(tools, "MAX_OUTPUT_BYTES", 1000)
        assert ask("pictures", fx.mp4(SCENES, UNEVEN)).status_code == 422


def test_a_file_that_is_too_large_is_not_read(ask, monkeypatch):
    monkeypatch.setattr(media.fetched.__wrapped__, "__defaults__", (1000,))
    assert ask("read", fx.wav(1)).status_code == 413


def test_a_file_above_four_gigabytes_is_read_by_the_locked_reader(folder):
    """Ten gigabytes, almost all of it holes: shows the positions, the memory and the limits, not the speed of a disk."""
    path = os.path.join(folder, "recording")
    fx.huge_mp4(path, SCENES * 10, [1000] * 60, 10 * 1024**3)
    assert os.path.getsize(path) == 10 * 1024**3 and os.stat(path).st_blocks * 512 < 100 * disk.MB
    report = tools.describe(path, folder)
    assert report["tracks"][0]["frames"] == 60 and report["problems"] == []
    recording = tools.Recording(path, folder, tools.READ_TIMEOUT)
    made = pictures.sample(recording)
    assert len(made["frames"]) == 60 and made["partly"] is False
    picture, place = pictures.frame_at(recording, 57.5, None)
    assert place["pts"] == 57000 and same_scene(picture, 57 % 6)


def test_a_long_recording_gets_more_time_but_not_without_end():
    assert tools.pictures_time(10**6) == 240
    assert tools.pictures_time(disk.MAX_MEDIA_BYTES) == 240 + 429


def test_the_temporary_disk_has_a_limit(ask, folder, monkeypatch):
    monkeypatch.setattr(disk, "WAIT_SECONDS", 0.1)
    monkeypatch.setattr(disk, "MAX_TEMP_BYTES", 1000)
    with pytest.raises(tools.HTTPException) as too_much:
        with disk.room_for(1001, folder):
            pass
    assert too_much.value.status_code == 413
    with disk.room_for(700, folder):
        with pytest.raises(tools.HTTPException) as busy:
            with disk.room_for(700, folder):
                pass
        assert busy.value.status_code == 503 and "busy" in busy.value.detail
    with disk.room_for(700, folder):  # given back
        pass
    monkeypatch.setattr(disk, "MAX_TEMP_BYTES", 2**60)
    with pytest.raises(tools.HTTPException) as full:
        with disk.room_for(2**50, folder):
            pass
    assert full.value.status_code == 503 and "disk space" in full.value.detail
    assert disk._taken == 0


def test_a_store_that_sends_more_than_it_announced_is_stopped(client, headers, monkeypatch):
    class Store:
        def get_object(self, Bucket, Key):
            return {"Body": io.BytesIO(fx.wav(2)), "ContentLength": 500}

    monkeypatch.setattr(media.render, "_s3_client", lambda: Store())
    assert client.post("/media/read", headers=headers, json={"storageKey": "k"}).status_code == 413


def test_the_answer_names_the_bytes_it_is_about(ask):
    import hashlib

    data = fx.wav(1)
    assert ask("read", data).json()["sha256"] == hashlib.sha256(data).hexdigest()
    picture = io.BytesIO()
    SCENES[0].save(picture, "PNG")
    assert ask("fingerprint", picture.getvalue()).json()["sha256"] == hashlib.sha256(picture.getvalue()).hexdigest()
    assert ask("fingerprint", b"not a picture").status_code == 400


@pytest.mark.parametrize("path, extra", [("read", {}), ("pictures", {}), ("fingerprint", {}), ("view", {"at": 0, "watermarkText": "w"})])
def test_other_bytes_than_those_received_are_never_read(ask, monkeypatch, path, extra):
    """The copy in the temporary folder is what every tool works on, so it is compared before any of them starts."""
    import hashlib

    data = fx.wav(1)
    right = hashlib.sha256(data).hexdigest()
    if path != "fingerprint":
        assert ask(path, data, sha256=right, **extra).status_code == 200
    for tool in ("describe", "Recording"):
        monkeypatch.setattr(tools, tool, lambda *_: pytest.fail("a tool was started"))
    monkeypatch.setattr(media.limits, "open_image", lambda *_: pytest.fail("the picture was opened"))
    answer = ask(path, data[:-1] + b"x", sha256=right, **extra)
    assert (answer.status_code, "received" in answer.json()["detail"]) == (409, True)


def test_a_missing_copy_is_told_from_a_store_that_fails(client, headers, monkeypatch):
    from botocore.exceptions import ClientError, EndpointConnectionError

    def store(error):
        class Store:
            def get_object(self, **_):
                raise error

        monkeypatch.setattr(media.render, "_s3_client", lambda: Store())
        body = {"storageKey": "k.png", "watermarkText": "w"}
        return [client.post(path, headers=headers, json=body).status_code for path in ("/media/read", "/render")]

    assert store(ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")) == [409, 409]
    assert store(ClientError({"Error": {"Code": "AccessDenied"}}, "GetObject")) == [500, 500]
    assert store(EndpointConnectionError(endpoint_url="http://127.0.0.1:9")) == [500, 500]
