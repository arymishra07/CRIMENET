"""
Makes the small invented recordings beside this file, one of every kind that is taken. Run it by hand, with a full FFmpeg
on the PATH, only when a kind is added: python samples/make.py. The tests need just the files.

Six drawings, half a second each, and with them six tones: 400, 600, 800, 1000, 1200 and 1400 Hz.
"""
import math
import os
import struct
import subprocess
import sys
import tempfile
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import media_fixtures as fx  # noqa: E402

RATE = 48000
H264 = "-c:v libx264 -crf 34 -bf 2 -g 25 -pix_fmt yuv420p"
AAC = "-c:a aac -b:a 24k -ac 1 -ar 16000"
SOUND = {
    "mp3.mp3": "-c:a libmp3lame -b:a 24k -ar 16000 -ac 1 -metadata title=x", "aac.aac": f"{AAC} -f adts",
    "amr.amr": "-c:a libopencore_amrnb -b:a 7.95k -ar 8000 -ac 1", "amr-wide.amr": "-c:a libvo_amrwbenc -b:a 12.65k -ar 16000 -ac 1",
    "voice-note.ogg": "-c:a libopus -b:a 16k -ac 1", "vorbis.ogg": "-c:a libvorbis -b:a 32k -ar 16000 -ac 1",
    "flac.flac": "-c:a flac -ar 8000 -ac 1", "wma.wma": "-c:a wmav2 -b:a 24k -ar 16000 -ac 1", "aiff.aiff": "-ar 8000 -ac 1",
    "caf.caf": "-c:a adpcm_ima_qt -ar 16000 -ac 1", "m4a.m4a": AAC, "gsm.wav": "-c:a libgsm_ms -ar 8000 -ac 1",
    "long.wav": "-ar 8000 -ac 1 -rf64 always",
}
VIDEO = {
    "mp4.mp4": f"{H264} {AAC}", "h265.mp4": f"-c:v libx265 -crf 36 -pix_fmt yuv420p10le -tag:v hvc1 -x265-params log-level=error {AAC}",
    "mov.mov": "-c:v mjpeg -q:v 25 -pix_fmt yuvj420p -r 6 -c:a pcm_mulaw -ar 8000 -ac 1", "3gp.3gp": "-c:v h263 -s 128x96 -q:v 20 -c:a libopencore_amrnb -b:a 7.95k -ar 8000 -ac 1",
    "mkv.mkv": f"{H264} -c:a ac3 -b:a 32k -ac 1 -ar 32000", "webm.webm": "-c:v libvpx-vp9 -crf 50 -b:v 0 -c:a libopus -b:a 16k -ac 1",
    "av1.webm": "-c:v libsvtav1 -crf 55 -preset 8 -c:a libopus -b:a 16k -ac 1", "avi.avi": "-c:v mpeg4 -q:v 20 -c:a libmp3lame -b:a 24k -ar 16000 -ac 1",
    "h264.avi": f"{H264} -c:a pcm_alaw -ar 8000 -ac 1", "wmv.wmv": "-c:v wmv2 -q:v 20 -c:a wmav2 -b:a 24k -ar 16000 -ac 1",
    "camera.ts": f"{H264} {AAC} -output_ts_offset 40000", "camcorder.m2ts": f"{H264} -c:a ac3 -b:a 32k -ac 1 -ar 32000 -mpegts_m2ts_mode 1",
    "mpeg.mpg": "-c:v mpeg2video -q:v 24 -bf 2 -c:a mp2 -b:a 32k -ar 16000 -ac 1", "flv.flv": f"{H264} -c:a libmp3lame -b:a 32k -ar 22050 -ac 1",
    "ogv.ogv": "-c:v libtheora -q:v 2 -c:a libvorbis -b:a 32k -ar 16000 -ac 1",
    "raw.mpv": "-an -c:v mpeg1video -q:v 24 -bf 2 -f mpeg1video", "raw.h264": f"-an {H264}", "raw.h265": "-an -c:v libx265 -crf 36 -pix_fmt yuv420p -x265-params log-level=error",
}


def main() -> None:
    with tempfile.TemporaryDirectory() as folder:
        tones = os.path.join(folder, "tones.wav")
        with wave.open(tones, "wb") as file:
            file.setparams((1, 2, RATE, 0, "NONE", ""))
            file.writeframes(b"".join(
                struct.pack("<h", round(12000 * math.sin(2 * math.pi * (400 + 200 * (2 * i // RATE)) * i / RATE))) for i in range(3 * RATE)))
        for number in range(6):
            fx.scene(number, (160, 120)).save(os.path.join(folder, f"{number}.png"))
        pictures = ["-framerate", "2", "-i", os.path.join(folder, "%d.png")]
        for name, how in {**SOUND, **VIDEO}.items():
            source = ["-i", tones] if name in SOUND else [*pictures, "-i", tones, *([] if "-r " in how else ["-r", "25"])]
            subprocess.run(["ffmpeg", "-y", "-v", "error", *source, *how.split(), "-bitexact", os.path.join(HERE, name)], check=True)


if __name__ == "__main__":
    main()
