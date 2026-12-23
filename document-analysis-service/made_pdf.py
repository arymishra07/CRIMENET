"""
Test help: PDFs made on the spot, all contents invented. A page can have a picture of text, a text layer
nobody sees, or both, and the two need not say the same.
"""
import io

from PIL import Image, ImageDraw, ImageFilter

from text_page import Fonts, _runs

WIDTH, HEIGHT, SIZE, DPI = 595, 842, 10, 200


def _pixels(points: float) -> int:
    return round(points * DPI / 72)


def _fonts() -> Fonts:
    return Fonts(_pixels(SIZE))


def _picture(lines, blurred) -> bytes:
    """`blurred` is a box in points that nobody could read any more."""
    fonts, sheet = _fonts(), Image.new("RGB", (_pixels(WIDTH), _pixels(HEIGHT)), "white")
    draw = ImageDraw.Draw(sheet)
    for x, top, text in lines:
        at = _pixels(x)
        for run, font in _runs(text):
            draw.text((at, _pixels(top)), run, font=fonts[font], fill="black", anchor="ls")
            at += fonts[font].getlength(run)
    if blurred:
        box = tuple(_pixels(side) for side in blurred)
        sheet.paste(sheet.crop(box).filter(ImageFilter.GaussianBlur(9)), box)
    out = io.BytesIO()
    sheet.save(out, "JPEG", quality=92)
    return out.getvalue()


def made_pdf(*pages) -> bytes:
    """Each page is a dict: `picture` and `layer` are lists of (x, baseline from the top, text) in points,
    `printed` the same for ordinary English text of the file, `stamp` such text in large letters at a slant,
    `blurred` a box of the picture."""
    letters = sorted({char for page in pages for _, _, text in page.get("layer", []) for char in text})
    code = {char: number for number, char in enumerate(letters, start=1)}
    names = "\n".join(f"<{number:04x}> <{char.encode('utf-16-be').hex()}>" for char, number in code.items())
    # A map may hold at most 100 names in one block.
    rows = names.split("\n")
    blocks = "".join(f"{len(rows[i:i + 100])} beginbfchar\n" + "\n".join(rows[i:i + 100]) + "\nendbfchar\n" for i in range(0, len(rows), 100))
    cmap = ("/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Made def\n"
            "1 begincodespacerange <0000> <ffff> endcodespacerange\n" + blocks + "endcmap end end").encode()

    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>", b"",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type0 /BaseFont /Made /Encoding /Identity-H /DescendantFonts [5 0 R] /ToUnicode 6 0 R >>",
        b"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Made /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity)"
        b" /Supplement 0 >> /DW 1000 /FontDescriptor 7 0 R >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(cmap), cmap),
        b"<< /Type /FontDescriptor /FontName /Made /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800"
        b" /Descent -200 /CapHeight 700 /StemV 80 >>",
    ]
    kids, fonts = [], _fonts()
    for page in pages:
        drawing, resources = [], b""
        if page.get("picture"):
            data = _picture(page["picture"], page.get("blurred"))
            objects.append(b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8"
                           b" /Filter /DCTDecode /Length %d >>\nstream\n%s\nendstream" % (_pixels(WIDTH), _pixels(HEIGHT), len(data), data))
            resources = b"/XObject << /P %d 0 R >>" % len(objects)
            drawing.append(f"q {WIDTH} 0 0 {HEIGHT} 0 0 cm /P Do Q")
        for x, top, text in page.get("printed", []):
            shown = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
            drawing.append(f"BT /F1 {SIZE} Tf {x} {HEIGHT - top} Td ({shown}) Tj ET")
        for x, top, text in page.get("stamp", []):
            drawing.append(f"BT /F1 32 Tf 0.87 0.5 -0.5 0.87 {x} {HEIGHT - top} Tm ({text}) Tj ET")
        for x, top, text in page.get("layer", []):
            wide = 100 * fonts.width(text) * 72 / DPI / (len(text) * SIZE)
            shown = "".join(f"{code[char]:04x}" for char in text)
            drawing.append(f"BT 3 Tr /F2 {SIZE} Tf {wide:.3f} Tz {x} {HEIGHT - top} Td <{shown}> Tj ET")
        content = "\n".join(drawing).encode("latin-1")
        objects.append(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(content), content))
        objects.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %d %d] /Contents %d 0 R /Resources << /Font"
                       b" << /F1 3 0 R /F2 4 0 R >> %s >> >>" % (WIDTH, HEIGHT, len(objects), resources))
        kids.append(len(objects))
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(f'{kid} 0 R' for kid in kids)}] /Count {len(kids)} >>".encode()

    out, offsets = bytearray(b"%PDF-1.7\n"), []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, start)
    return bytes(out)
