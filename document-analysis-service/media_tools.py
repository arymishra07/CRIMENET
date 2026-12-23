"""
Reads one stored recording with FFprobe and FFmpeg: tracks, time stamps, clocks, still pictures.

The file is hostile until proven otherwise. Its kind is taken from its first bytes (media_kinds.py), the matching reader is
named to FFmpeg, which so never guesses a playlist, and every run goes through media_sandbox.py. What FFmpeg prints is never
passed on, because it can quote the file.
"""
import json
import logging
import os
import re
import signal
import subprocess
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from fractions import Fraction

from fastapi import HTTPException

import media_kinds as kinds

logger = logging.getLogger(__name__)

HERE = os.path.dirname(os.path.abspath(__file__))
FFMPEG_DIR = "/opt/ffmpeg"

MAX_TRACKS = 16
MAX_SECONDS = 8 * 3600
MAX_FRAMES = 1_000_000
LATEST_SHOWN = 10          # seconds between storing a picture and showing it; real ones take a fraction of one
MAX_PIXELS = 8192 * 4352
MAX_OUTPUT_BYTES = 64 * 1024 * 1024
READ_TIMEOUT = 120
PICTURES_TIMEOUT = 240
VIEW_TIMEOUT = 60
SAMPLED_PER_SECOND = 25_000_000   # bytes; a long recording gets that much more time for its overview, 10 GB about seven minutes

SAMPLE_SIZE = 256          # side of the small grey picture a frame is compared by
MAX_SAMPLES = 600
# Every second is looked at when that much decoding is affordable (five minutes of full HD at 30 pictures a second).
MAX_DECODED_PIXELS = 9_000 * 1920 * 1080
SHEET_COLUMNS, SHEET_ROWS = 4, 3
VIEW_WIDTH = 1600
WAVE_SIZE = "1200x240"
WAVE_SECONDS = 10

# What the FFmpeg of the Dockerfile can decode, by the names FFprobe gives.
PICTURE_CODECS = {
    "h264", "hevc", "mpeg4", "mpeg1video", "mpeg2video", "h263", "h263p", "mjpeg", "vp8", "vp9", "av1", "theora", "flv1", "svq1", "svq3",
    "msmpeg4v1", "msmpeg4v2", "msmpeg4v3", "wmv1", "wmv2", "wmv3", "vc1"}
SOUND_CODECS = {
    "aac", "aac_latm", "mp1", "mp2", "mp3", "ac3", "eac3", "dts", "alac", "flac", "opus", "vorbis", "speex", "amr_nb", "amr_wb", "wmav1",
    "wmav2", "wmapro", "wmavoice", "nellymoser", "qcelp", "evrc", "gsm", "gsm_ms", "g723_1", "g729", "pcm_u8", "pcm_s8", "pcm_s16le",
    "pcm_s16be", "pcm_s24le", "pcm_s24be", "pcm_s32le", "pcm_s32be", "pcm_f32le", "pcm_f32be", "pcm_f64le", "pcm_f64be", "pcm_alaw",
    "pcm_mulaw", "pcm_bluray", "pcm_dvd", "adpcm_ms", "adpcm_ima_wav", "adpcm_ima_qt", "adpcm_g722", "adpcm_g726", "adpcm_g726le",
    "adpcm_swf"}

# Kinds that say nothing about their length, or where it is a guess from the size.
WITHOUT_LENGTH = (kinds.MP3, kinds.AAC, kinds.AMR, *kinds.WITHOUT_TIMES)

CLOCK_TAGS = ("creation_time", "date", "time_reference", "com.apple.quicktime.creationdate")


def refuse(status: int, detail: str) -> HTTPException:
    return HTTPException(status, detail)


def kind_of(path: str) -> kinds.Kind:
    kind = kinds.kind_of(path)
    if not kind:
        raise refuse(422, "The content of this file is not a recording this server can read")
    return kind


def needs_its_table(path: str) -> None:
    """An MP4 is of no use without its table of contents, which most cameras write last. Said plainly, as it is a common loss."""
    size, at = os.path.getsize(path), 0
    with open(path, "rb") as file:
        while at + 8 <= size:
            file.seek(at)
            length, name = int.from_bytes(file.read(4), "big"), file.read(4)
            if name in (b"moov", b"moof"):
                return
            length = int.from_bytes(file.read(8), "big") if length == 1 else length
            if length < 8:
                break
            at += length
    raise refuse(422, "The recording is damaged: its table of contents is missing, as after an interrupted recording or copy")


def input_of(kind: kinds.Kind) -> list:
    # Off by default as well; written down because they decide whether a video may point to another file.
    closed = ["-enable_drefs", "0", "-use_absolute_path", "0"] if kind.reader == "mov" else []
    # These write a time only now and then; the pictures between are counted on from it.
    counted = ["-fflags", "+genpts"] if kind.reader in ("mpeg", "mpegts") else []
    return ["-protocol_whitelist", "file", *counted, "-f", kind.reader, *closed]


def run(program: str, arguments: list, path: str, folder: str, seconds: float, most: int | None = None) -> tuple:
    """What the program printed, and whether it reported errors on the way."""
    out_dir = os.path.join(folder, "out")
    os.makedirs(out_dir, exist_ok=True)
    printed, errors = os.path.join(folder, "printed"), os.path.join(folder, "errors")
    command = [
        sys.executable, "-I", os.path.join(HERE, "media_sandbox.py"), str(max(1, int(seconds))), str(most or MAX_OUTPUT_BYTES),
        path, out_dir, f"{FFMPEG_DIR}/{program}", "-hide_banner", "-v", "error", *arguments]
    with open(printed, "wb") as out, open(errors, "wb") as err:
        try:
            code = subprocess.run(
                command, cwd=folder, env={"PATH": "/usr/bin:/bin"}, stdin=subprocess.DEVNULL, stdout=out, stderr=err,
                timeout=seconds).returncode
        except subprocess.TimeoutExpired:
            raise refuse(504, "Reading this recording took longer than allowed")
    if code == 97:
        logger.error("FFmpeg was not started: this computer cannot lock it down (Landlock and seccomp are needed)")
        raise refuse(503, "The media reader is not available: this server cannot lock it down")
    if code in (-signal.SIGKILL, -signal.SIGXCPU):
        raise refuse(504, "Reading this recording took more time or memory than allowed")
    if code != 0:
        logger.warning("%s ended with code %s", program, code)
        raise refuse(422, "The recording is damaged, or larger inside than the media reader allows")
    with open(printed, "rb") as out:
        return out.read(), os.path.getsize(errors) > 0


def shown(text: str) -> str:
    """A note from the file, without characters that could disguise it."""
    kept = "".join(c for c in str(text) if unicodedata.category(c)[0] != "C")
    return " ".join(kept.split())[:80]


def raw_clocks(answer: dict) -> list:
    """Clocks as they stand in the file. Nobody checked them, and most say nothing about their zone."""
    places = [("file", answer.get("format", {}))] + [(f"track {s['index']}", s) for s in answer["streams"]]
    clocks = []
    for place, holder in places:
        tags = {name.lower(): value for name, value in holder.get("tags", {}).items()}
        for name in CLOCK_TAGS:
            if name not in tags:
                continue
            value = shown(tags[name])
            zone = None
            if name == "creation_time":
                # The header holds a bare number of seconds. FFprobe adds the Z; the camera did not.
                value = re.sub(r"(\.0+)?Z$", "", value)
            else:
                stated = re.search(r"\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:?\d\d)$", value)
                zone = stated.group(1) if stated else None
            clocks.append({"place": place, "field": name, "value": value, "zone": zone})
    return clocks


def whole(value):
    """Time stamps travel as JSON numbers, which are exact only up to 2^53."""
    if value is None:
        return None
    if abs(int(value)) >= 2**53:
        raise refuse(422, "The recording has time stamps that no camera writes")
    return int(value)


def track_of(stream: dict) -> dict:
    kind = stream.get("codec_type")
    if kind == "video" and stream.get("disposition", {}).get("attached_pic"):
        kind = "cover"
    track = {
        "index": stream["index"],
        "kind": kind if kind in ("video", "audio", "cover") else "other",
        "codec": stream.get("codec_name"),
        "timeBase": stream["time_base"],
        "startPts": whole(stream.get("start_pts")),
        "durationPts": whole(stream.get("duration_ts")),
    }
    if kind in ("video", "cover"):
        turned = [side["rotation"] for side in stream.get("side_data_list", []) if "rotation" in side]
        track |= {"width": stream.get("width"), "height": stream.get("height"), "rotation": int(turned[0]) if turned else 0}
    if kind == "audio":
        track |= {"sampleRate": int(stream.get("sample_rate", 0)), "channels": stream.get("channels")}
    return track


class Recording:
    """The tracks of one file, read once per request."""

    def __init__(self, path: str, folder: str, seconds: float):
        self.path, self.folder = path, folder
        self.kind = kind_of(path)
        if self.kind.reader == "mov":
            needs_its_table(path)
        self.input = input_of(self.kind)
        printed, self.errors = run("ffprobe", [
            *self.input, "-show_entries",
            "format=duration,start_time:format_tags:stream=index,codec_type,codec_name,time_base,start_pts,duration_ts,width,height,pix_fmt,"
            "avg_frame_rate,r_frame_rate,sample_rate,channels:stream_tags:stream_disposition=attached_pic:stream_side_data=rotation",
            "-of", "json", path], path, folder, seconds)
        answer = json.loads(printed)
        self.container = self.kind.name
        self.streams = answer.get("streams", [])
        if len(self.streams) > MAX_TRACKS:
            raise refuse(413, f"The recording has more than {MAX_TRACKS} tracks")
        self.tracks = [track_of(stream) for stream in self.streams]
        self.clocks = raw_clocks({"format": {}, **answer, "streams": self.streams})
        self.problems = set()
        # Whether the file itself says when each picture is shown, and by how many numbers it is shown later than stored.
        self.own_times, self.later = True, 0
        self.listed = {}
        self.video = self.first("video")
        self.audio = self.first("audio")
        if not self.video and not self.audio:
            raise refuse(422, "The file has neither a picture track nor a sound track that can be read")
        self.start = self.first_moment()
        # Where FFmpeg counts from when it is told to begin later in the file.
        self.file_start = Fraction(answer.get("format", {}).get("start_time") or 0)
        self.duration = answer.get("format", {}).get("duration")
        if self.kind in WITHOUT_LENGTH or self.duration is None:
            self.duration = self.measured(seconds)
        elif self.video and self.kind in (kinds.MPEG, kinds.STREAM):
            self.duration = max(self.duration, self.measured(seconds), key=float)
        if self.duration is not None and float(self.duration) > MAX_SECONDS:
            raise refuse(413, f"The recording is longer than {MAX_SECONDS // 3600} hours")

    def first(self, kind: str):
        return next((track for track in self.tracks if track["kind"] == kind), None)

    def base(self) -> Fraction:
        return Fraction(self.video["timeBase"])

    def first_moment(self) -> Fraction:
        """
        The time stamp that stands for second zero. MP4 counts from zero by its own rule. Others go on counting where a
        camera was, some from 1970, so there it is the earliest time any track begins with.
        """
        starts = [t["startPts"] * Fraction(t["timeBase"]) for t in (self.video, self.audio) if t and t["startPts"] is not None]
        return Fraction(0) if self.kind.reader in ("mov", "wav") or not starts else min(starts)

    def packets(self, track: dict, seconds: float) -> list:
        """(time, time of decoding, length, key frame) of every stored piece of a track that is shown, in the order of the file."""
        if track["index"] in self.listed:
            return self.listed[track["index"]]
        printed, errors = run("ffprobe", [
            *self.input, "-select_streams", str(track["index"]), "-show_entries", "packet=pts,dts,duration,size,flags", "-of", "csv=p=0",
            self.path], self.path, self.folder, seconds)
        self.errors |= errors
        found = []
        # Old camera systems end their MPEG files with a piece that holds no picture and names a time minutes later.
        latest = LATEST_SHOWN / Fraction(track["timeBase"]) if self.kind in (kinds.MPEG, kinds.STREAM) else None
        for line in printed.decode().splitlines():
            pts, dts, length, size, flags = line.split(",")[:5]
            if latest and "N/A" not in (pts, dts) and int(pts) - int(dts) > latest:
                continue
            # Size 0: nothing new was stored, the picture before stays. D: an edit in the file says it is not shown.
            if size != "0" and "D" not in flags:
                found.append((*(None if value == "N/A" else int(value) for value in (pts, dts, length)), "K" in flags))
        self.listed[track["index"]] = found
        return found

    def measured(self, seconds: float) -> str | None:
        """How long the recording is by its own pieces, where the file does not say it or only lets it be guessed."""
        end = self.end_of(self.video or self.audio, seconds)
        return None if end is None else f"{max(0.0, float(end)):.6f}"

    def end_of(self, track: dict, seconds: float) -> Fraction | None:
        """When the last piece of a track ends, counted from the start of the recording."""
        if track is self.video:
            times, _ = self.frame_times(seconds)
            end = times[-1] + (times[-1] - times[0]) // max(1, len(times) - 1)
        else:
            ends = [(pts if pts is not None else dts) + (length or 0) for pts, dts, length, _ in self.packets(track, seconds)
                    if pts is not None or dts is not None]
            if not ends:
                return None
            end = max(ends)
        return end * Fraction(track["timeBase"]) - self.start

    def ends_early(self, seconds: float) -> bool:
        """
        Whether the head of the file promises more than there is, as after a power cut or a broken copy. The length is
        then what is there. The last picture may stand for a while, so its usual time on show is allowed for.
        """
        if self.duration is None or self.kind.reader in ("mov", "wav"):
            return False
        allowed = max(1.0, 2 * float((self.video or {}).get("longestGap") or 0) * float(self.base() if self.video else 0))
        ends = 0.0
        for track in (self.video, self.audio):
            if track and float(self.duration) - ends > allowed:
                ends = max(ends, float(self.end_of(track, seconds) or 0))
        if float(self.duration) - ends <= allowed:
            return False
        self.duration = f"{ends:.6f}"
        return True

    def frame_times(self, seconds: float) -> tuple:
        """Presentation time stamps of the first picture track in the order they are shown, and which are key frames."""
        packets = self.packets(self.video, seconds)
        found = {pts: key for pts, _, _, key in packets if pts is not None}
        if self.kind in kinds.WITHOUT_TIMES:
            # The file has only pictures. They are counted at the rate it names, or else 25 in a second.
            self.problems.add("NO_OWN_TIMES")
            self.own_times = False
            step = int(1 / (self.rate() * self.base()))
            found = {number * step: key for number, (_, _, _, key) in enumerate(packets)}
        elif self.kind.reader == "avi" and len(found) < len(packets) or not found:
            self.own_times = False
            found = self.decoded_later(packets, seconds)
        if not found:
            raise refuse(422, "No picture in the recording has a time stamp")
        if len(found) > MAX_FRAMES:
            raise refuse(413, f"The recording has more than {MAX_FRAMES} pictures")
        for pts in (min(found), max(found)):
            whole(pts)
        second = 1 / self.base()
        order = [dts for _, dts, _, _ in packets if dts is not None]
        if any(after < before - second for before, after in zip(order, order[1:])):
            self.problems.add("TIMES_JUMP_BACK")
        times = sorted(found)
        return times, [pts for pts in times if found[pts]]

    def decoded_later(self, packets: list, seconds: float) -> dict:
        """
        An AVI numbers its pictures in the order they are stored. H.264 may show them in another order, and so begins to
        show them a few numbers later: by how many, the first picture tells.
        """
        order = [(dts, key) for _, dts, _, key in packets if dts is not None]
        if not order:
            return {}
        first = os.path.join(self.folder, "out", "first.times")
        run("ffmpeg", [
            *self.decoder(), "-copyts", "-i", self.path, "-map", f"0:{self.video['index']}", "-frames:v", "1", "-fps_mode", "passthrough",
            "-enc_time_base", "demux", "-c:v", "rawvideo", "-f", "framecrc", first], self.path, self.folder, seconds)
        begins = listed_times(first, self.base())
        self.later = begins[0] - order[0][0] if begins else 0
        return {dts + self.later: key for dts, key in order}

    def rate(self) -> Fraction:
        """Pictures in a second, as the head of the file states or FFmpeg assumes."""
        stream = self.streams[self.video["index"]]
        for name in ("avg_frame_rate", "r_frame_rate"):
            over, under = (int(part) for part in stream.get(name, "0/0").split("/"))
            if over and under:
                return Fraction(over, under)
        return Fraction(25)

    def since_start(self, pts: int) -> Fraction:
        """Seconds from the start of the recording to a picture."""
        return pts * self.base() - self.start

    def begin_at(self, moment: Fraction) -> list:
        """Arguments that make FFmpeg start reading at a moment, given on the clock of the time stamps."""
        after = moment - self.file_start
        return ["-ss", f"{float(after):.6f}"] if after > 0 else []

    def picture_track(self) -> dict:
        if self.video["codec"] not in PICTURE_CODECS:
            raise refuse(422, f"The pictures are stored in a way this server cannot show ({self.video['codec']})")
        size = (self.video.get("width") or 0) * (self.video.get("height") or 0)
        if not size:
            raise refuse(422, "The size of the pictures is not known, so none can be shown")
        if size > MAX_PIXELS:
            raise refuse(413, "The pictures of this recording are larger than allowed")
        return self.video

    def sound_track(self) -> dict:
        if self.audio["codec"] not in SOUND_CODECS:
            raise refuse(422, f"The sound is stored in a way this server cannot show ({self.audio['codec']})")
        return self.audio

    def decoder(self) -> list:
        # -y: a second try writes over what a first one left.
        return ["-nostdin", "-y", "-threads", "2", "-filter_complex_threads", "1", "-max_pixels", str(MAX_PIXELS), *self.input]


def listed_times(path: str, base: Fraction) -> list:
    """Time stamps FFmpeg wrote beside the pictures, in the units of the track."""
    unit, found = None, []
    with open(path) as file:
        for line in file:
            if line.startswith("#tb"):
                unit = Fraction(line.split(":")[1].strip())
            elif not line.startswith("#"):
                found.append(int(line.split(",")[2]) * unit / base)
    return [int(pts) for pts in found]


def pictures_time(size: int) -> int:
    return PICTURES_TIMEOUT + size // SAMPLED_PER_SECOND


def spread(times: list) -> dict:
    """How evenly the pictures follow each other. A phone or a chat program often does not keep one rate."""
    gaps = [b - a for a, b in zip(times, times[1:])]
    if not gaps:
        return {"frames": len(times), "firstPts": times[0], "lastPts": times[-1], "shortestGap": None, "longestGap": None, "variableRate": None}
    # 1/30 of a second does not fit most time bases, so gaps of an even recording still differ by one tick.
    return {
        "frames": len(times), "firstPts": times[0], "lastPts": times[-1], "shortestGap": min(gaps), "longestGap": max(gaps),
        "variableRate": max(gaps) - min(gaps) > 1}


def cut_short(path: str) -> bool:
    """Whether a WAV announces more sound than it holds. FFmpeg takes what is there and says nothing."""
    size = os.path.getsize(path)
    with open(path, "rb") as file:
        at, large = 12, None
        while at + 8 <= size:
            file.seek(at)
            name, length = file.read(4), int.from_bytes(file.read(4), "little")
            if name == b"ds64":
                # A WAV above 4 GB says its real lengths here.
                large = int.from_bytes(file.read(16)[8:], "little")
            if name == b"data":
                # 0 and the highest number are left by a recorder that never came back to write the length.
                length = large if length == 0xFFFFFFFF and large is not None else length
                return at + 8 + length > size and length not in (0, 0xFFFFFFFF)
            at += 8 + length + length % 2
    return True


def recorder_clock(recording: Recording) -> list:
    """Camera recorders of one make write the date and time of their own clock beside every picture, with no zone."""
    if recording.kind is not kinds.DAV:
        return []
    begun = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=int(recording.start))
    return [{"place": "file", "field": "recorder_clock", "value": begun.strftime("%Y-%m-%dT%H:%M:%S"), "zone": None}]


def tool_version() -> str:
    first = subprocess.run([f"{FFMPEG_DIR}/ffmpeg", "-version"], capture_output=True, timeout=10, env={}).stdout.decode()
    return first.split(" ")[2] if first.startswith("ffmpeg version ") else "unknown"


def describe(path: str, folder: str) -> dict:
    recording = Recording(path, folder, READ_TIMEOUT)
    frames = None
    if recording.video:
        frames, _ = recording.frame_times(READ_TIMEOUT)
        recording.video |= spread(frames)
        if len([t for t in recording.tracks if t["kind"] == "video"]) > 1:
            recording.problems.add("MORE_PICTURE_TRACKS")
    early = recording.ends_early(READ_TIMEOUT)
    if recording.errors or early or (recording.kind is kinds.WAV and cut_short(path)):
        recording.problems.add("PARTLY_UNREADABLE")
    return {
        "tool": "FFmpeg", "toolVersion": tool_version(), "container": recording.container, "duration": recording.duration,
        "start": f"{float(recording.start):.6f}", "tracks": recording.tracks, "audio": "PRESENT" if recording.audio else "ABSENT",
        "clocks": recorder_clock(recording) + recording.clocks, "problems": sorted(recording.problems), "frameTimes": frames}
