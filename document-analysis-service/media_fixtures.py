"""Invented recordings for the tests, written box by box, so that every time stamp in them is known exactly."""
import io
import random
import struct
import wave

from PIL import Image, ImageDraw


def box(kind: bytes, *parts: bytes) -> bytes:
    body = b"".join(parts)
    return struct.pack(">I4s", len(body) + 8, kind) + body


def full(kind: bytes, *parts: bytes, flags: int = 0) -> bytes:
    return box(kind, struct.pack(">I", flags), *parts)


def ints(*values: int) -> bytes:
    return struct.pack(f">{len(values)}I", *values)


MATRIX = ints(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)


def another_file(path: str) -> bytes:
    """A data reference of the old Macintosh kind: "the pictures are not in here, open that file"."""
    name = path.rsplit("/", 1)[-1].encode()[:27]
    alias = bytearray(150)
    alias[8 + 2] = 2
    alias[10] = 4
    alias[11:15] = b"disk"
    alias[50] = len(name)
    alias[51:51 + len(name)] = name
    alias[130:134] = struct.pack(">hh", 0, 0)
    target = path.encode()
    tail = struct.pack(">hh", 2, len(target)) + target + (b"\0" if len(target) % 2 else b"")
    tail += struct.pack(">hh", 18, len(target)) + target + (b"\0" if len(target) % 2 else b"") + struct.pack(">hh", -1, 0)
    return full(b"dref", ints(1), full(b"alis", bytes(alias), tail))


def track(number: int, video: bool, entry: bytes, times: list, sizes: list, offset: int, scale: int, start: int, reference,
          places: list | None = None) -> bytes:
    """`places` are the positions of the samples in a file above 4 GB; without them they follow each other from `offset`."""
    runs = b"".join(ints(1, duration) for duration in times)
    length = sum(times)
    size = struct.unpack(">HH", entry[24:28]) if video else (0, 0)
    table = box(
        b"stbl", full(b"stsd", ints(1), box(b"jpeg" if video else b"sowt", entry)),
        full(b"stts", ints(len(times)), runs), full(b"stsc", ints(1, 1, 1 if places else len(sizes), 1)),
        full(b"stsz", ints(0, len(sizes)), ints(*sizes)),
        full(b"co64", ints(len(places)), struct.pack(f">{len(places)}Q", *places)) if places else full(b"stco", ints(1, offset)))
    # An empty edit moves the first picture away from time zero.
    edits = box(b"edts", full(b"elst", ints(2, start, 0xFFFFFFFF, 0x10000, length, 0, 0x10000))) if start else b""
    return box(
        b"trak",
        full(b"tkhd", ints(0, 0, number, 0, start + length, 0, 0, 0, 0), MATRIX, ints(size[0] << 16, size[1] << 16), flags=7),
        edits,
        box(b"mdia", full(b"mdhd", ints(0, 0, scale, length, 0)),
            full(b"hdlr", ints(0), b"vide" if video else b"soun", ints(0, 0, 0), b"\0"),
            box(b"minf", full(b"vmhd", ints(0, 0), flags=1) if video else full(b"smhd", ints(0)),
                box(b"dinf", reference or full(b"dref", ints(1), full(b"url ", flags=1))), table)))


def mp4(pictures: list, durations: list, scale: int = 1000, sound: bytes = b"", created: int = 0, start: int = 0,
        reference: bytes = b"", brand: bytes = b"isom") -> bytes:
    """
    Each picture is on show for the duration beside it, in units of 1/scale second. `sound` is 8000 Hz 16-bit mono.
    `created` is the clock of the header, in seconds since 1904.
    """
    samples = [encoded.getvalue() for encoded in map(_jpeg, pictures)]
    first = box(b"ftyp", brand, ints(512), brand)
    body = b"".join(samples)
    tracks, at = [], len(first) + 8
    if samples:
        width, height = pictures[0].size
        entry = ints(0) + struct.pack(">HHHH", 0, 1, 0, 0) + ints(0, 0, 0) + struct.pack(">HH", width, height)
        entry += ints(72 << 16, 72 << 16, 0) + struct.pack(">H", 1) + bytes(32) + struct.pack(">Hh", 24, -1)
        tracks.append(track(1, True, entry, durations, [len(s) for s in samples], at, scale, start, reference))
        at += len(body)
    if sound:
        entry = ints(0) + struct.pack(">HHHHHHHH", 0, 1, 0, 0, 0, 0, 1, 16) + ints(0, 8000 << 16)
        count = len(sound) // 2
        tracks.append(track(2, False, entry, [1] * count, [2] * count, at, 8000, 0, b""))
    length = start + sum(durations)
    header = full(b"mvhd", ints(created, created, scale, length, 0x10000), b"\1\0", bytes(10), MATRIX, bytes(24), ints(3))
    return first + box(b"mdat", body, sound) + box(b"moov", header, *tracks)


def huge_mp4(path: str, pictures: list, durations: list, size: int) -> None:
    """A video of `size` bytes whose pictures lie far apart. The rest are holes, which take no room on the disk."""
    samples = [encoded.getvalue() for encoded in map(_jpeg, pictures)]
    first = box(b"ftyp", b"isom", ints(512), b"isom")
    places = [len(first) + 16 + number * ((size - 10**6) // len(samples)) for number in range(len(samples))]
    width, height = pictures[0].size
    entry = ints(0) + struct.pack(">HHHH", 0, 1, 0, 0) + ints(0, 0, 0) + struct.pack(">HH", width, height)
    entry += ints(72 << 16, 72 << 16, 0) + struct.pack(">H", 1) + bytes(32) + struct.pack(">Hh", 24, -1)
    header = full(b"mvhd", ints(0, 0, 1000, sum(durations), 0x10000), b"\1\0", bytes(10), MATRIX, bytes(24), ints(3))
    moov = box(b"moov", header, track(1, True, entry, durations, [len(s) for s in samples], 0, 1000, 0, b"", places))
    with open(path, "wb") as file:
        file.write(first + struct.pack(">I4sQ", 1, b"mdat", size - len(first) - len(moov)))
        for place, sample in zip(places, samples):
            file.seek(place)
            file.write(sample)
        file.seek(size - len(moov))
        file.write(moov)


def _jpeg(picture: Image.Image) -> io.BytesIO:
    out = io.BytesIO()
    picture.save(out, "JPEG", quality=85)
    return out


def tone(seconds: float, rate: int = 8000) -> bytes:
    return b"".join(struct.pack("<h", 9000 if (i // 10) % 2 else -9000) for i in range(int(seconds * rate)))


def wav(seconds: float, rate: int = 8000, origin: tuple = ()) -> bytes:
    """`origin` is the (date, time) a recorder wrote into the file."""
    out = io.BytesIO()
    with wave.open(out, "wb") as file:
        file.setparams((1, 2, rate, 0, "NONE", ""))
        file.writeframes(tone(seconds, rate))
    data = out.getvalue()
    if not origin:
        return data
    note = bytes(256 + 32 + 32) + origin[0].encode() + origin[1].encode() + bytes(8 + 2 + 64 + 190)
    data = data[:12] + b"bext" + struct.pack("<I", len(note)) + note + data[12:]
    return data[:4] + struct.pack("<I", len(data) - 8) + data[8:]


def scene(number: int, size=(320, 240), logo: bool = False) -> Image.Image:
    """A busy drawing, different for every number."""
    make = random.Random(number)
    picture = Image.new("RGB", size, tuple(make.randrange(60, 200) for _ in range(3)))
    draw = ImageDraw.Draw(picture)
    for _ in range(60):
        x, y = make.randrange(size[0]), make.randrange(size[1])
        w, h = make.randrange(10, 90), make.randrange(10, 70)
        colour = tuple(make.randrange(256) for _ in range(3))
        (draw.ellipse if make.random() < 0.5 else draw.rectangle)([x, y, x + w, y + h], fill=colour)
    return with_logo(picture) if logo else picture


def with_logo(picture: Image.Image, box_=(10, 10, 70, 50)) -> Image.Image:
    draw = ImageDraw.Draw(picture)
    draw.rectangle(box_, fill="red")
    draw.ellipse([box_[0] + 10, box_[1] + 5, box_[2] - 10, box_[3] - 5], fill="white")
    return picture


def title_card(background="navy", size=(320, 240)) -> Image.Image:
    """The kind of picture that many unrelated videos share: a logo in the middle of nothing."""
    return with_logo(Image.new("RGB", size, background), (120, 90, 200, 150))
