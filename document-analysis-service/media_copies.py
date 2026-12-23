"""
What is made from a recording to be heard: plain sound for the reading of speech, and a copy that every browser plays.

The copy is for looking and listening only. It keeps the times of the recording, so a moment in it is the same moment in
the recording, but it may be smaller and is another file with a fingerprint of its own. The original stays the evidence.
"""
import os
from fractions import Fraction
from typing import NamedTuple

import media_tools as tools
from media_tools import Recording, refuse

SOUND_RATE = 16_000
MAX_SOUND_SECONDS = 600

PLAY_TIMEOUT = 1800
MAX_PLAYED_BYTES = 2 * 1024 * 1024 * 1024
# Pictures are only passed on while a station's line can follow: 12 million bits in a second.
MAX_PASSED_RATE = 12_000_000
# About two hours of full HD; more would keep the reader busy for longer than it is given.
MAX_DRAWN_PIXELS = 200_000 * 1920 * 1080
WIDTH, HEIGHT = 960, 540
PLAIN_PIXELS = ("yuv420p", "yuvj420p")


class Playable(NamedTuple):
    path: str
    mime: str
    how: str        # PICTURES_AS_RECEIVED, REDUCED or SOUND


def target_of(recording: Recording, name: str) -> str:
    return os.path.join(recording.folder, "out", name)


def sound_part(recording: Recording, start: float, seconds: float) -> str | None:
    """A part of the first sound track, as 16 kHz mono WAV. Gaps stay as silence, so every word keeps its time. None: nothing there."""
    if not recording.audio:
        raise refuse(422, "This recording has no sound")
    track = recording.sound_track()
    if recording.duration is not None and start >= float(recording.duration):
        return None
    begins = recording.start + Fraction(start)
    target = target_of(recording, "sound.wav")
    tools.run("ffmpeg", [
        *recording.decoder(), *recording.begin_at(begins), "-t", f"{seconds:.6f}", "-copyts", "-i", recording.path, "-filter_complex",
        # Two steps: the second counts its first sample in the rate it is given.
        f"[0:{track['index']}]aresample={SOUND_RATE},aresample=async=1:first_pts={round(begins * SOUND_RATE)},"
        f"aformat=sample_fmts=s16:channel_layouts=mono[s]",
        "-map", "[s]", "-c:a", "pcm_s16le", "-f", "wav", target,
    ], recording.path, recording.folder, tools.VIEW_TIMEOUT + tools.pictures_time(os.path.getsize(recording.path)))
    return target if os.path.exists(target) and os.path.getsize(target) > 100 else None


def passes_on(recording: Recording) -> bool:
    """Whether browsers show the pictures as they are: H.264 with 8 bits in the usual colours, with its own times."""
    stream = recording.streams[recording.video["index"]]
    length = float(recording.duration or 0)
    return (
        recording.video["codec"] == "h264" and stream.get("pix_fmt") in PLAIN_PIXELS and recording.own_times and length > 0
        and os.path.getsize(recording.path) * 8 / length <= MAX_PASSED_RATE)


def sound_for(recording: Recording, codec: list) -> list:
    if not recording.audio or recording.audio["codec"] not in tools.SOUND_CODECS:
        return []
    stereo = (recording.audio.get("channels") or 1) > 1
    return ["-map", f"0:{recording.audio['index']}", *codec, "-ac", "2" if stereo else "1", "-b:a", "96k" if stereo else "64k"]


def playing_copy(recording: Recording) -> Playable:
    """The times are moved so that zero is the start of the recording, for the pictures and the sound alike."""
    aac = ["-c:a", "aac", "-ar", "48000"]
    moved = ["-output_ts_offset", f"{-float(recording.start):.6f}"]
    common = [*recording.decoder(), "-copyts", "-i", recording.path]
    if not recording.video:
        recording.sound_track()
        target = target_of(recording, "play.m4a")
        made = Playable(target, "audio/mp4", "SOUND")
        arguments = [*common, *sound_for(recording, aac), *moved, "-movflags", "+faststart", "-f", "mp4", target]
    else:
        track = recording.picture_track()
        times, _ = recording.frame_times(tools.READ_TIMEOUT)
        if passes_on(recording):
            target = target_of(recording, "play.mp4")
            made = Playable(target, "video/mp4", "PICTURES_AS_RECEIVED")
            arguments = [
                *common, "-map", f"0:{track['index']}", "-c:v", "copy", *sound_for(recording, aac), *moved, "-movflags", "+faststart",
                "-f", "mp4", target]
        else:
            if len(times) * track["width"] * track["height"] > MAX_DRAWN_PIXELS:
                raise refuse(413, "This recording is too long for a copy that plays in a browser. Its moments can be opened as pictures")
            target = target_of(recording, "play.webm")
            made = Playable(target, "video/webm", "REDUCED")
            # Kept in shape, never enlarged, even numbers of rows and columns.
            size = (rf"scale=w='trunc(min(1\,min({WIDTH}/(iw*max(sar\,1))\,{HEIGHT}/ih))*iw*max(sar\,1)/2)*2'"
                    rf":h='trunc(min(1\,min({WIDTH}/(iw*max(sar\,1))\,{HEIGHT}/ih))*ih/2)*2',setsar=1,format=yuv420p")
            arguments = [
                *common, "-filter_complex", f"[0:{track['index']}]{size}[v]", "-map", "[v]", "-fps_mode", "vfr", "-c:v", "libvpx", "-deadline",
                "realtime", "-cpu-used", "8", "-b:v", "1000k", "-g", "120", "-auto-alt-ref", "0", "-threads", "2",
                *sound_for(recording, ["-c:a", "libopus"]), *moved, "-f", "webm", target]
    tools.run(
        "ffmpeg", arguments, recording.path, recording.folder, PLAY_TIMEOUT + os.path.getsize(recording.path) // tools.SAMPLED_PER_SECOND,
        MAX_PLAYED_BYTES)
    if not os.path.exists(made.path) or not os.path.getsize(made.path):
        raise refuse(422, "No copy that plays in a browser could be made of this recording")
    return made
