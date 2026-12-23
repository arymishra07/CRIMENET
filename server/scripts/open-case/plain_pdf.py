"""A PDF of plain text with the fonts every reader has. Enough for a printed list; needs no library."""
import textwrap

WIDTH, LINES = 95, 62


def pages_of(lines):
    rows = []
    for line in lines:
        rows += textwrap.wrap(line, WIDTH, replace_whitespace=False, subsequent_indent="    ") or [""]
    return [rows[i:i + LINES] for i in range(0, len(rows), LINES)] or [[""]]


def write_pdf(path, title, lines):
    pages = pages_of(lines)
    objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"]
    kids = []
    for number, rows in enumerate(pages, 1):
        text = [f"{title}   page {number} of {len(pages)}", "", *rows]
        body = "".join("(%s) '\n" % r.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)") for r in text)
        body = f"BT /F1 9 Tf 12 TL 40 806 Td\n{body}ET"
        objects.append(f"<< /Length {len(body.encode('cp1252', 'replace'))} >>\nstream\n{body}\nendstream")
        objects.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents {len(objects)} 0 R >>")
        kids.append(f"{len(objects)} 0 R")
    objects[1] = f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(kids)}] >>"
    out, places = bytearray(b"%PDF-1.4\n"), []
    for number, text in enumerate(objects, 1):
        places.append(len(out))
        out += f"{number} 0 obj\n{text}\nendobj\n".encode("cp1252", "replace")
    start = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode() + "".join(f"{p:010d} 00000 n \n" for p in places).encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode()
    path.write_bytes(out)
