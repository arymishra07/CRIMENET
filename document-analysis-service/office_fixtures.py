"""Old Office files made on the spot, byte by byte, so that no real one has to lie in the repository. Every name is invented."""
import io
import struct
import zipfile

FREE, END, FAT = 0xFFFFFFFF, 0xFFFFFFFE, 0xFFFFFFFD
BANK_ROWS = [
    ["TESTNAGAR CO-OPERATIVE BANK"], ["Account No : 501000012345678"], [],
    ["Txn Date", "Value Date", "Narration", "Withdrawal", "Deposit", "Balance"],
    [("date", 45383), ("date", 45384), "UPI TEST SHOP", 500.5, None, 99499.5],
    [("date", 45384.5), ("date", 45384), "SALARY", None, 25000, 124499.5],
    ["*** End of statement ***"],
]


def ole(streams: dict) -> bytes:
    """A container of Office 97 with these streams. Each is filled up to 4096 bytes, so that none needs the small store."""
    parts, chain, entries = b"", [], []
    for name, body in streams.items():
        body = body.ljust(4096, b"\0")
        count = -(-len(body) // 512)
        first = len(chain)
        chain += [first + at + 1 for at in range(count - 1)] + [END]
        parts += body.ljust(count * 512, b"\0")
        entries.append((name, 2, first, len(body)))
    names, folder = [("Root Entry", 5, END, 0), *entries], b""
    for at, (name, kind, first, size) in enumerate(names):
        written = (name + "\0").encode("utf-16-le")
        right = at + 1 if 0 < at < len(names) - 1 else FREE
        folder += written.ljust(64, b"\0") + struct.pack("<HBBIII", len(written), kind, 1, FREE, right, 1 if at == 0 and entries else FREE)
        folder += b"\0" * 36 + struct.pack("<IQ", first, size)
    folder = folder.ljust(-(-len(folder) // 512) * 512, b"\0")
    at_folder = len(chain)
    count = len(folder) // 512
    chain += [at_folder + at + 1 for at in range(count - 1)] + [END]
    at_fat = len(chain)
    fats = 1
    while (at_fat + fats) * 4 > fats * 512:
        fats += 1
    chain += [FAT] * fats
    chain += [FREE] * (fats * 128 - len(chain))
    head = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\0" * 16 + struct.pack("<HHHHH", 0x3E, 3, 0xFFFE, 9, 6) + b"\0" * 6
    head += struct.pack("<IIIIIIIII", 0, fats, at_folder, 0, 4096, END, 0, END, 0)
    head += struct.pack("<109I", *[at_fat + at for at in range(fats)], *[FREE] * (109 - fats))
    return head + parts + folder + struct.pack(f"<{len(chain)}I", *chain)


def _record(kind: int, body: bytes = b"") -> bytes:
    return struct.pack("<HH", kind, len(body)) + body


def _letters(text: str) -> bytes:
    return struct.pack("<HB", len(text), 1) + text.encode("utf-16-le")


def biff(sheets: list, locked: bool = False) -> bytes:
    """A workbook of Excel 97: [(name, hidden, rows)]. A cell is text, a number, None or ("date", day number)."""
    bodies = []
    for _name, _hidden, rows in sheets:
        body = _record(0x0809, struct.pack("<HHHHII", 0x0600, 0x10, 0, 1997, 0, 6))
        for row, cells in enumerate(rows):
            for column, cell in enumerate(cells):
                if isinstance(cell, str):
                    body += _record(0x0204, struct.pack("<HHH", row, column, 0) + _letters(cell))
                elif cell is not None:
                    is_date = isinstance(cell, tuple)
                    body += _record(0x0203, struct.pack("<HHHd", row, column, 1 if is_date else 0, cell[1] if is_date else cell))
        bodies.append(body + _record(0x0A))
    start = _record(0x0809, struct.pack("<HHHHII", 0x0600, 5, 0, 1997, 0, 6)) + (_record(0x2F, b"\1\0\1\0\1\0" + b"\7" * 48) if locked else b"")
    start += _record(0x42, struct.pack("<H", 1200)) + b"".join(_record(0xE0, struct.pack("<HH", 0, form) + b"\0" * 16) for form in (0, 22))
    lengths = sum(4 + 8 + len(name) * 2 for name, _hidden, _rows in sheets) + 4
    at = len(start) + lengths
    for (name, hidden, _rows), body in zip(sheets, bodies):
        start += _record(0x85, struct.pack("<IBBBB", at, int(hidden), 0, len(name), 1) + name.encode("utf-16-le"))
        at += len(body)
    return start + _record(0x0A) + b"".join(bodies)


def xls(sheets: list, locked: bool = False) -> bytes:
    return ole({"Workbook": biff(sheets, locked)})


def blip(picture: bytes, instance: int = 0x6E0, record: int = 0xF01E) -> bytes:
    """A picture as Word keeps it in the file."""
    return struct.pack("<HHI", instance << 4, record, 17 + len(picture)) + picture[-16:] + b"\xff" + picture


def doc(pieces: list, notes: str = "", header: str = "", data: bytes = b"", flags: int = 0) -> bytes:
    """A Word file of 97. Each piece is stored on its own, the first one last; plain Latin ones with one byte a letter."""
    text_at, body, table, places, at = 2048, b"", b"", [0], 0
    stored = []
    for piece in [*pieces, notes, header]:
        narrow = piece.isascii()
        stored.append((narrow, piece.encode("cp1252" if narrow else "utf-16-le")))
        places.append(places[-1] + len(piece))
    offsets = {}
    for number in reversed(range(len(stored))):
        offsets[number] = text_at + len(body)
        body += stored[number][1] + b"\0" * (len(stored[number][1]) % 2)
    for number, (narrow, _bytes) in enumerate(stored):
        table += struct.pack("<HIH", 0, offsets[number] * 2 | 0x40000000 if narrow else offsets[number], 0)
    table = struct.pack(f"<{len(places)}I", *places) + table
    clx = b"\1" + struct.pack("<H", 2) + b"\0\0" + b"\2" + struct.pack("<I", len(table)) + table
    head = bytearray(text_at)
    struct.pack_into("<HH", head, 0, 0xA5EC, 193)
    struct.pack_into("<H", head, 0x0A, 0x0200 | flags)
    struct.pack_into("<8i", head, 0x4C, sum(map(len, pieces)), len(notes), len(header), 0, 0, 0, 0, 0)
    struct.pack_into("<II", head, 0x1A2, at, len(clx))
    return ole({"WordDocument": bytes(head) + body, "1Table": clx, **({"Data": data} if data else {})})


def packed(parts: dict) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as package:
        for name, body in parts.items():
            package.writestr(name, body)
    return out.getvalue()


OPEN = ('xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" '
        'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"')


def ods(rows: str) -> bytes:
    sheet = f'<table:table table:name="Statement">{rows}</table:table>'
    return packed({"mimetype": "application/vnd.oasis.opendocument.spreadsheet",
                   "content.xml": f"<office:document-content {OPEN}><office:body><office:spreadsheet>{sheet}</office:spreadsheet></office:body></office:document-content>"})


def odt(body: str, more: dict = {}) -> bytes:
    return packed({"mimetype": "application/vnd.oasis.opendocument.text", **more,
                   "content.xml": f"<office:document-content {OPEN}><office:body><office:text>{body}</office:text></office:body></office:document-content>"})
