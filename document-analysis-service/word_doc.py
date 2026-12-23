"""Text and pictures of a Word file of 1993 to 2003 (.doc), taken from its own parts without a word processor."""
import io
import struct

from read_table import Refused

# Marks of Word inside the text, as they are written out here. A cell ends with 7; so does a row, right after its last cell.
MARKS = {0x07: "\t", 0x0B: "\n", 0x0C: "\n\n", 0x0D: "\n", 0x0E: "\n", 0x1E: "-", 0xA0: " ", 0x2002: " ", 0x2003: " ", 0x2009: " ", 0x09: "\t"}
FIELD_BEGINS, FIELD_SHOWS, FIELD_ENDS = 0x13, 0x14, 0x15

# How a stored picture begins: its kind, whether a second mark of 16 bytes stands before it, and what it is.
_PICTURES = {}
for _instances, _record, _ending in (
        ((0x3D4, 0x3D5), 0xF01A, "emf"), ((0x216, 0x217), 0xF01B, "wmf"), ((0x542, 0x543), 0xF01C, "pict"),
        ((0x46A, 0x46B), 0xF01D, "jpg"), ((0x6E2, 0x6E3), 0xF01D, "jpg"), ((0x6E0, 0x6E1), 0xF01E, "png"),
        ((0x7A8, 0x7A9), 0xF01F, "dib"), ((0x6E4, 0x6E5), 0xF029, "tif"), ((0x46A, 0x46B), 0xF02A, "jpg")):
    for _second, _instance in enumerate(_instances):
        _PICTURES[struct.pack("<HH", _instance << 4, _record)] = (bool(_second), _ending)


def plain(text: str) -> str:
    """The text as it is shown: marks become breaks, and of a field only its result is kept, not its instruction."""
    out, fields = [], []
    for letter in text.replace("\x07\x07", "\x07\n"):
        code = ord(letter)
        if code == FIELD_BEGINS:
            fields.append([len(out), False])
        elif code == FIELD_SHOWS and fields:
            del out[fields[-1][0]:]
            fields[-1][1] = True
        elif code == FIELD_ENDS and fields:
            place, shown = fields.pop()
            if not shown:
                del out[place:]
        elif code in MARKS:
            out.append(MARKS[code])
        elif code >= 0x20 or letter == "\n":
            out.append(letter)
    return "".join(out)


def _pieces(clx: bytes, stream: bytes, old: bool) -> list:
    """The text in its order. Word keeps it in pieces that may lie anywhere in the file."""
    at = 0
    while at < len(clx) and clx[at] == 1:
        at += 3 + struct.unpack_from("<H", clx, at + 1)[0]
    if at >= len(clx) or clx[at] != 2:
        raise Refused("DAMAGED")
    size = struct.unpack_from("<I", clx, at + 1)[0]
    table = clx[at + 5:at + 5 + size]
    count = (len(table) - 4) // 12
    places = struct.unpack_from(f"<{count + 1}I", table)
    out = []
    for number in range(count):
        length = places[number + 1] - places[number]
        start = struct.unpack_from("<I", table, 4 * (count + 1) + 8 * number + 2)[0]
        if length <= 0:
            continue
        if old or start & 0x40000000:
            start = start if old else (start & 0x3FFFFFFF) // 2
            piece = stream[start:start + length].decode("cp1252", "replace")
        else:
            piece = stream[start:start + 2 * length].decode("utf-16-le", "replace")
        out.append(piece)
    return out


def read_doc(contents: bytes) -> tuple:
    """(text, what is only beside it, pictures as [ending, bytes], pictures of a kind that is not taken out)."""
    import olefile

    with olefile.OleFileIO(io.BytesIO(contents)) as ole:
        if ole.exists("EncryptedPackage"):
            raise Refused("LOCKED")
        if not ole.exists("WordDocument"):
            raise Refused("NOT_WORD")
        stream = ole.openstream("WordDocument").read()
        kind, version = struct.unpack_from("<HH", stream)
        flags = struct.unpack_from("<H", stream, 0x0A)[0]
        if kind not in (0xA5EC, 0xA5DC):
            raise Refused("DAMAGED")
        if flags & 0x0100:
            raise Refused("LOCKED")
        if version < 193:
            return _before_97(stream, flags)
        name = "1Table" if flags & 0x0200 else "0Table"
        if not ole.exists(name):
            raise Refused("DAMAGED")
        table = ole.openstream(name).read()
        data = ole.openstream("Data").read() if ole.exists("Data") else b""
    place, size = struct.unpack_from("<II", stream, 0x1A2)
    whole = "".join(_pieces(table[place:place + size], stream, False))
    # One after the other: the text, footnotes, headers and footers, (macros), comments, endnotes, text boxes.
    counts = struct.unpack_from("<8i", stream, 0x4C)
    parts, at = [], 0
    for count in counts:
        parts.append(whole[at:at + max(0, count)])
        at += max(0, count)
    if len(whole) < counts[0]:
        raise Refused("DAMAGED")
    beside = [("Header or footer", parts[2]), ("Footnote", parts[1]), ("Endnote", parts[5]), ("Text box", parts[6] + parts[7]), ("Comment", parts[4])]
    return (plain(parts[0]), [(label, plain(text).strip()) for label, text in beside if plain(text).strip()], *pictures_in(data, stream))


def _before_97(stream: bytes, flags: int) -> tuple:
    first, last = struct.unpack_from("<II", stream, 0x18)
    count = struct.unpack_from("<I", stream, 0x34)[0]
    if flags & 0x0004:
        place, size = struct.unpack_from("<II", stream, 0x160)
        text = "".join(_pieces(stream[place:place + size], stream, True))[:count]
    else:
        text = stream[first:first + min(count, max(0, last - first))].decode("cp1252", "replace")
    if not text and count:
        raise Refused("DAMAGED")
    # Pictures of these years are drawings in a form nothing here opens; their places are marked in the text.
    return plain(text), [], [], text.count("\x01")


def pictures_in(*streams: bytes) -> tuple:
    found, others, seen = [], 0, set()
    for stream in streams:
        for mark, (second, ending) in _PICTURES.items():
            at = stream.find(mark)
            while at >= 0:
                size = struct.unpack_from("<I", stream, at + 4)[0] if at + 8 <= len(stream) else 0
                body = stream[at + 8:at + 8 + size]
                skip = 16 + 16 * second + (34 if ending in ("emf", "wmf", "pict") else 1)
                if skip < size == len(body) and body[:16] not in seen:
                    seen.add(body[:16])
                    if ending in ("jpg", "png", "tif"):
                        found.append((at, ending, body[skip:]))
                    else:
                        others += 1
                at = stream.find(mark, at + 1)
    return [[ending, body] for _at, ending, body in sorted(found, key=lambda one: one[0])], others
