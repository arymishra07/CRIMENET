"""Still pictures made from a recording: an overview, the frame on show at one moment, and what frames are compared by."""
import os
from fractions import Fraction

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

import media_tools as tools
from media_kinds import WITHOUT_TIMES
from media_tools import Recording, listed_times, refuse

HASH_SIDE = 16
DETAIL_TILES = 4
# These have no list of where each picture lies, so FFmpeg may land a little after the moment it is told.
WITHOUT_INDEX = ("mpeg", "mpegts", "dhav", "ogg", "asf", "flv")


def clock(seconds) -> str:
    """1:02:03.250, the time since the start of the recording."""
    thousandths = round(Fraction(seconds) * 1000)
    sign, thousandths = ("-" if thousandths < 0 else ""), abs(thousandths)
    minutes, rest = divmod(thousandths, 60_000)
    return f"{sign}{minutes // 60}:{minutes % 60:02}:{rest // 1000:02}.{rest % 1000:03}"


def without_bars(grey: np.ndarray) -> np.ndarray:
    """
    Cuts off the even bars a player puts above and below a video, or left and right of it. Only on one of the two
    axes, and only while half of the picture stays: cutting more would leave the logo of a title card alone.
    """
    kept = []
    for axis in (0, 1):
        busy = np.where(grey.std(axis=1 - axis) > 4)[0]
        kept.append((busy[0], busy[-1] + 1) if len(busy) else (0, grey.shape[axis]))
    share = [(end - start) / grey.shape[axis] for axis, (start, end) in enumerate(kept)]
    axis = 0 if share[0] < share[1] else 1
    if share[axis] < 0.5:
        return grey
    return grey[kept[axis][0]:kept[axis][1]] if axis == 0 else grey[:, kept[axis][0]:kept[axis][1]]


def fingerprint(grey: np.ndarray) -> dict:
    """
    256 bits that say how light and dark are spread over the picture, and in how many of 16 fields there is any
    detail. A logo in the middle of nothing fills few fields, so such a picture can be told from a scene.
    It describes the whole picture. No face, person or voice is looked for.
    """
    grey = without_bars(grey)
    small = cv2.resize(grey, (64, 64), interpolation=cv2.INTER_AREA).astype(np.float32)
    waves = cv2.dct(small)[:HASH_SIDE, :HASH_SIDE].flatten()
    waves[0] = 0  # overall brightness
    bits = np.packbits(waves > np.median(waves))

    middle = cv2.resize(grey, (128, 128), interpolation=cv2.INTER_AREA).astype(np.float32)
    detail = middle - cv2.GaussianBlur(middle, (0, 0), 4)
    side = 128 // DETAIL_TILES
    fields = detail.reshape(DETAIL_TILES, side, DETAIL_TILES, side).swapaxes(1, 2).reshape(-1, side * side)
    return {"hash": bits.tobytes().hex(), "detail": int((np.sqrt((fields**2).mean(axis=1)) > 4).sum())}


def fingerprint_of_picture(image: Image.Image) -> dict:
    grey = np.asarray(ImageOps.exif_transpose(image).convert("L"))
    return fingerprint(cv2.resize(grey, (tools.SAMPLE_SIZE, tools.SAMPLE_SIZE), interpolation=cv2.INTER_AREA))


def sample(recording: Recording) -> dict:
    """Small pictures spread over the video, each with its fingerprint, and an overview of twelve."""
    track = recording.picture_track()
    times, keys = recording.frame_times(tools.PICTURES_TIMEOUT)
    base = recording.base()
    length = float((times[-1] - times[0]) * base)
    step = max(1.0, length / tools.MAX_SAMPLES)
    every_second = len(times) * track["width"] * track["height"] <= tools.MAX_DECODED_PIXELS
    source = times if every_second else keys

    chosen, last = 0, None
    for pts in source:
        if last is None or float((pts - last) * base) >= step:
            chosen, last = chosen + 1, pts
    pick = rf"isnan(prev_selected_t)+gte(t-prev_selected_t\,{step:.6f})"
    named = None
    if not every_second and not recording.own_times:
        # Given only key frames, FFmpeg has to guess the times of such a file, and guesses wrong. They are taken by number.
        every = max(1, -(-len(keys) // chosen))
        pick, named = rf"not(mod(n\,{every}))", keys[::every]
        chosen = len(named)
    apart = max(1, -(-chosen // (tools.SHEET_COLUMNS * tools.SHEET_ROWS)))

    out = os.path.join(recording.folder, "out")
    grey, stamps, sheet = (os.path.join(out, name) for name in ("samples.grey", "samples.times", "sheet.ppm"))
    graph = (
        f"[0:{track['index']}]select='{pick}',split=2[a][b];"
        f"[a]scale={tools.SAMPLE_SIZE}:{tools.SAMPLE_SIZE}:flags=area,format=gray,split=2[c][d];"
        rf"[b]select='not(mod(n\,{apart}))',scale=320:-2,format=rgb24,tile={tools.SHEET_COLUMNS}x{tools.SHEET_ROWS}:color=white[e]")
    same_times = ["-fps_mode", "passthrough", "-enc_time_base", "filter"]
    _, errors = tools.run("ffmpeg", [
        *([] if every_second else ["-skip_frame", "nokey"]), *recording.decoder(), "-copyts", "-i", recording.path,
        "-filter_complex", graph,
        "-map", "[c]", *same_times, "-c:v", "rawvideo", "-f", "rawvideo", grey,
        "-map", "[d]", *same_times, "-c:v", "rawvideo", "-f", "framecrc", stamps,
        "-map", "[e]", "-frames:v", "1", "-c:v", "ppm", "-f", "rawvideo", sheet,
    ], recording.path, recording.folder, tools.pictures_time(os.path.getsize(recording.path)))

    pictures = np.fromfile(grey, np.uint8).reshape(-1, tools.SAMPLE_SIZE, tools.SAMPLE_SIZE)
    found = named or listed_times(stamps, base)
    known = set(times)
    frames = [(pts, picture) for pts, picture in zip(found, pictures) if pts in known]
    # A damaged file may show a picture or two at a moment it does not list. Those are left out, not moved.
    if len(found) != len(pictures) or len(frames) * 2 <= len(found):
        raise refuse(422, "The pictures of this recording could not be matched to their time stamps")
    on_sheet = found[::apart][:tools.SHEET_COLUMNS * tools.SHEET_ROWS]
    return {
        "method": "EVERY_SECOND" if every_second else "KEY_FRAMES",
        "step": step,
        "partly": errors or len(frames) < len(found),
        "frames": [{"pts": pts, **fingerprint(picture)} for pts, picture in frames],
        "overview": labelled(Image.open(sheet).convert("RGB"), [clock(recording.since_start(pts)) for pts in on_sheet]),
        "overviewPts": on_sheet,
    }


def labelled(sheet: Image.Image, labels: list) -> Image.Image:
    width, height = sheet.width // tools.SHEET_COLUMNS, sheet.height // tools.SHEET_ROWS
    draw, font = ImageDraw.Draw(sheet), ImageFont.load_default(16)
    for number, label in enumerate(labels):
        x, y = number % tools.SHEET_COLUMNS * width, number // tools.SHEET_COLUMNS * height
        draw.rectangle([x, y, x + 10 + draw.textlength(label, font=font), y + 22], fill="black")
        draw.text((x + 5, y + 2), label, font=font, fill="white")
    return sheet


def wave(recording: Recording, start: float = 0, seconds: float | None = None) -> Image.Image:
    """The loudness of the first sound track over time."""
    track = recording.sound_track()
    target = os.path.join(recording.folder, "out", "wave.ppm")
    part = [] if seconds is None else ["-ss", f"{start:.6f}", "-t", f"{seconds:.6f}"]
    tools.run("ffmpeg", [
        *recording.decoder(), *part, "-i", recording.path, "-filter_complex",
        f"[0:{track['index']}]showwavespic=s={tools.WAVE_SIZE}:split_channels=1:colors=navy,format=rgb24[w]",
        "-map", "[w]", "-frames:v", "1", "-c:v", "ppm", "-f", "rawvideo", target,
    ], recording.path, recording.folder, tools.PICTURES_TIMEOUT if seconds is None else tools.VIEW_TIMEOUT)
    if not os.path.exists(target) or not os.path.getsize(target):
        raise refuse(422, "The sound of this recording is damaged and cannot be drawn")
    drawn = Image.open(target).convert("RGB")
    # FFmpeg leaves the background black.
    pixels = np.asarray(drawn).copy()
    pixels[pixels.sum(axis=2) == 0] = 255
    return Image.fromarray(pixels)


def frame_at(recording: Recording, at: float | None, pts: int | None) -> tuple:
    """The picture on show at a moment, never the nearest one of another moment."""
    recording.picture_track()
    times, keys = recording.frame_times(tools.VIEW_TIMEOUT)
    base, since = recording.base(), recording.since_start
    if pts is None:
        shown = [i for i, stamp in enumerate(times) if since(stamp) <= Fraction(at)]
        end = since(times[0]) + Fraction(recording.duration or 0)
        if not shown:
            raise refuse(404, f"The first picture of this recording is shown at {clock(since(times[0]))}")
        if Fraction(at) > max(end, since(times[-1])):
            raise refuse(404, f"This recording ends at {clock(max(end, since(times[-1])))}")
        index = shown[-1]
    elif pts in times:
        index = times.index(pts)
    else:
        raise refuse(404, "This recording has no picture with that time stamp")
    wanted = times[index]

    target = os.path.join(recording.folder, "out", "frame.ppm")
    graph = (rf"[0:{recording.video['index']}]select=eq(pts\,{wanted}),"
             rf"scale='min({tools.VIEW_WIDTH}\,iw)':-2,format=rgb24[f]")
    # First from the key frame before it; a file with a wrong index is read from its start. Reading stops soon after the
    # moment: a picture that is not found there is not found in the hours that follow either.
    early = 1 if recording.kind.reader in WITHOUT_INDEX else 0
    before = (max((key for key in keys if key <= wanted), default=times[0]) - recording.later) * base - early
    # A file without times cannot be entered in the middle: it would count from there.
    nearby = [] if recording.kind in WITHOUT_TIMES else recording.begin_at(before)
    tries = [["-noaccurate_seek", *nearby, "-t", f"{float(wanted * base - before) + 5:.6f}"]] if nearby else []
    for seek in (*tries, ["-t", f"{float(wanted * base - recording.file_start) + 5:.6f}"]):
        tools.run("ffmpeg", [
            *recording.decoder(), *seek, "-copyts", "-i", recording.path, "-filter_complex", graph,
            "-map", "[f]", "-frames:v", "1", "-c:v", "ppm", "-f", "rawvideo", target,
        ], recording.path, recording.folder, tools.VIEW_TIMEOUT)
        if os.path.exists(target) and os.path.getsize(target):
            break
    else:
        raise refuse(422, "The picture at this moment is damaged and cannot be shown")
    neighbours = {"previous": times[index - 1] if index else None, "next": times[index + 1] if index + 1 < len(times) else None}
    return Image.open(target).convert("RGB"), {"pts": wanted, "seconds": float(since(wanted)), **neighbours}


def sound_at(recording: Recording, at: float) -> tuple:
    length = float(recording.duration or 0)
    if at > length:
        raise refuse(404, f"This recording ends at {clock(length)}")
    start = max(0.0, min(at - tools.WAVE_SECONDS / 2, length - tools.WAVE_SECONDS))
    seconds = min(tools.WAVE_SECONDS, length - start)
    picture = wave(recording, start, seconds)
    draw, font = ImageDraw.Draw(picture), ImageFont.load_default(16)
    x = round((at - start) / seconds * (picture.width - 1)) if seconds else 0
    draw.line([x, 0, x, picture.height], fill="red", width=2)
    for label, place in ((clock(start), 4), (clock(start + seconds), picture.width - 90)):
        draw.text((place, picture.height - 22), label, font=font, fill="black")
    return picture, {"pts": None, "seconds": at, "previous": None, "next": None}
