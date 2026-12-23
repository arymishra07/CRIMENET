"""Held-out families that need the document service's libraries. None of them existed while the modules were built, no
rule or word list was fitted to them, and a wrong answer here is reported and not repaired.

- `signed-by-hand`: signed PDFs put together byte by byte with another library than the one that checks them.
- `drawn-with-cairo`: pages from another PDF writer; some show something else than their text says.
- `poor-scans`: small, turned and noisy pictures of a page, stored by Pillow.
- `opencv-video`: MPEG-4 video written by OpenCV, and what people do with a screenshot of it.
- `sound-by-hand`: a WAV header with 24-bit stereo, written here.
"""
import io
import os
import struct
import tempfile

import cairosvg
import cv2
import numpy as np
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.serialization import pkcs7
from PIL import Image, ImageDraw, ImageFont

import signature_fixtures as sf

NOW, DAY = sf.NOW, sf.DAY


def jpeg(picture: Image.Image, quality: int) -> bytes:
    out = io.BytesIO()
    picture.convert("RGB").save(out, "JPEG", quality=quality)
    return out.getvalue()


def add_all(bench):
    signed_by_hand(bench)
    drawn_with_cairo(bench)
    poor_scans(bench)
    opencv_video(bench)


# ---- signed-by-hand

ROOM = 12_000


def _signed(cert, key, others=(), text="Reply of the supplier: INR 85000", pss=False) -> bytes:
    page = f"BT /F1 12 Tf 40 100 Td ({text}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [6 0 R] /SigFlags 3 >> >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Annots [6 0 R] /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(page), page),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Annot /Subtype /Widget /FT /Sig /T (Reply) /Rect [0 0 0 0] /F 132 /P 3 0 R /V 7 0 R >>",
        b"<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /M (D:20261201100000+05'30')"
        b" /ByteRange [0 0000000000 0000000000 0000000000] /Contents <" + b"0" * ROOM + b"> >>",
    ]
    out, offsets = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"), []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, start)

    first = out.index(b"/Contents <") + len(b"/Contents ")
    after = first + ROOM + 2
    ranges = b"/ByteRange [0 %010d %010d %010d]" % (first, after, len(out) - after)
    at = out.index(b"/ByteRange")
    out[at:at + len(ranges)] = ranges
    builder = pkcs7.PKCS7SignatureBuilder().set_data(bytes(out[:first]) + bytes(out[after:]))
    more = {"rsa_padding": padding.PSS(padding.MGF1(hashes.SHA256()), padding.PSS.DIGEST_LENGTH)} if pss else {}
    builder = builder.add_signer(cert, key, hashes.SHA256(), **more)
    for other in others:
        builder = builder.add_certificate(other)
    signature = builder.sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary]).hex().encode()
    out[first + 1:first + 1 + len(signature)] = signature
    return bytes(out)


def _updated(pdf: bytes, text: str) -> bytes:
    """A later update that draws another text on the signed page, with its own table of objects."""
    page = f"BT /F1 12 Tf 40 100 Td ({text}) Tj ET".encode()
    before = pdf.rindex(b"startxref\n") + len(b"startxref\n")
    previous = int(pdf[before:pdf.index(b"\n", before)])
    out = bytearray(pdf)
    at = len(out)
    out += b"4 0 obj\n<< /Length %d >>\nstream\n%s\nendstream\nendobj\n" % (len(page), page)
    start = len(out)
    out += b"xref\n4 1\n%010d 00000 n \ntrailer\n<< /Size 8 /Root 1 0 R /Prev %d >>\nstartxref\n%d\n%%%%EOF\n" % (at, previous, start)
    return bytes(out)


def signed_by_hand(bench):
    issuer = sf.Issuer("TEST ISSUER THREE - NOT REAL")
    cert, key = issuer.issue(name="TEST HAND SIGNER - NOT REAL")
    trust = bench.trust("by-hand", pem=issuer.pem())
    good = _signed(cert, key, [issuer.cert])

    def add(name, data):
        bench.job(f"hand-{name}", "signatures", data, trust=trust)

    add("whole", good)
    add("byte-changed", good.replace(b"INR 85000", b"INR 25000"))
    add("page-changed", _updated(good, "Reply of the supplier: INR 25000"))
    add("bytes-after", good + b"% a line that somebody added\n")
    add("pss", _signed(cert, key, [issuer.cert], pss=True))
    own = rsa.generate_private_key(65537, 2048)
    lone = sf.Issuer("TEST SELF SIGNED - NOT REAL")
    add("self-signed", _signed(lone._build(lone.name, own, NOW - 10 * DAY, NOW + 300 * DAY), own))
    middle_key = rsa.generate_private_key(65537, 2048)
    middle = sf.Issuer("TEST BRANCH ISSUER - NOT REAL")
    middle.key = middle_key
    middle_cert = issuer._build(middle.name, middle_key, NOW - 900 * DAY, NOW + 900 * DAY, ca=True)
    leaf, leaf_key = middle.issue(name="TEST BRANCH SIGNER - NOT REAL")
    add("through-branch", _signed(leaf, leaf_key, [middle_cert]))
    add("branch-missing", _signed(leaf, leaf_key))


# ---- drawn-with-cairo


def _svg(*parts: str) -> bytes:
    body = "".join(parts)
    return cairosvg.svg2pdf(bytestring=(
        f'<svg xmlns="http://www.w3.org/2000/svg" width="595pt" height="842pt" viewBox="0 0 595 842" font-family="DejaVu Serif">{body}</svg>').encode())


def _t(x, y, text, size=12, **style) -> str:
    more = "".join(f' {name.replace("_", "-")}="{value}"' for name, value in style.items())
    return f'<text x="{x}" y="{y}" font-size="{size}"{more}>{text}</text>'


LINES = [_t(60, 90, "Receipt of an invented hardware shop"), _t(60, 130, "Receipt number HW-7731 of 14/08/2026"),
         _t(60, 170, "Paid in cash for steel pipes and fittings"), _t(60, 210, "Sum received Rs 46,250.00")]


def drawn_with_cairo(bench):
    bench.job("cairo-plain", "analyze", _svg(*LINES))
    bench.job("cairo-white-text", "analyze", _svg(*LINES, _t(60, 250, "Sum received Rs 92,500.00", fill="white")))
    # The old sum stays in the file under a white patch, and another one is drawn over it.
    bench.job("cairo-covered", "analyze", _svg(*LINES, '<rect x="55" y="195" width="260" height="22" fill="white"/>', _t(60, 210, "Sum received Rs 16,250.00")))
    bench.job("cairo-tiny-text", "analyze", _svg(*LINES, _t(60, 300, "Balance of Rs 30,000.00 is still due by the buyer", size=1)))
    bench.job("cairo-table", "analyze", _svg(
        _t(60, 60, "Delivery challan of an invented shop, three kinds of goods in one table"),
        *[f'<path d="M60 {y} H460" stroke="black"/>' for y in (80, 110, 140, 170)], *[f'<path d="M{x} 80 V170" stroke="black"/>' for x in (60, 260, 360, 460)],
        *[_t(x, y, text) for y, row in ((100, ("Goods", "Pieces", "Sum")), (130, ("Pipe 25 mm", "120", "31,500.00")), (160, ("Elbow joint", "295", "14,750.00")))
          for x, text in zip((66, 266, 366), row)]))


# ---- poor-scans


def _sheet(lines, dpi, size=11) -> Image.Image:
    scale = dpi / 72
    sheet = Image.new("L", (round(595 * scale), round(842 * scale)), 255)
    font = ImageFont.truetype("DejaVuSans.ttf", round(size * scale))
    for row, line in enumerate(lines):
        ImageDraw.Draw(sheet).text((60 * scale, (80 + 34 * row) * scale), line, font=font, fill=20)
    return sheet


def _stored(sheet: Image.Image, dpi) -> bytes:
    out = io.BytesIO()
    sheet.convert("RGB").save(out, "PDF", resolution=dpi, quality=60)
    return out.getvalue()


SCAN = ["Memo of an invented transport company", "Consignment number TC-90817 of 03/06/2026", "Freight charged for the load Rs 38,460.00", "Vehicle and driver are not named here"]


def poor_scans(bench):
    rng = np.random.default_rng(17)
    bench.job("scan-96-dpi", "analyze", _stored(_sheet(SCAN, 96), 96))
    bench.job("scan-turned-2", "analyze", _stored(_sheet(SCAN, 150).rotate(2, fillcolor=255), 150))
    bench.job("scan-upside-down", "analyze", _stored(_sheet(SCAN, 150).rotate(180), 150))
    grey = np.asarray(_sheet(SCAN, 150), dtype=np.float32)
    shade = np.linspace(0.45, 1, grey.shape[1])[None, :]
    noisy = np.clip(grey * shade + rng.normal(0, 22, grey.shape), 0, 255).astype(np.uint8)
    bench.job("scan-dark-noisy", "analyze", _stored(Image.fromarray(noisy), 150))


# ---- opencv-video


def _street(second: float, size=(640, 360)) -> np.ndarray:
    """A made-up street: houses that stay, a sky that gets darker, a van that passes."""
    rng = np.random.default_rng(int(second) // 5 + 300)
    picture = np.full((size[1], size[0], 3), (200 - int(second) * 3, 170, 140), np.uint8)
    for left in range(0, size[0], 80):
        top = int(rng.integers(60, 200))
        cv2.rectangle(picture, (left, top), (left + int(rng.integers(50, 78)), 300), tuple(int(v) for v in rng.integers(40, 230, 3)), -1)
        for y in range(top + 15, 280, 40):
            cv2.rectangle(picture, (left + 12, y), (left + 28, y + 16), tuple(int(v) for v in rng.integers(0, 255, 3)), -1)
    cv2.rectangle(picture, (int(second * 40) % 640, 285), (int(second * 40) % 640 + 110, 335), (30, 30, 200), -1)
    return picture


def _video(seconds: int, fps: int, first: int = 0) -> bytes:
    path = os.path.join(tempfile.mkdtemp(), "made.mp4")
    writer = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"mp4v"), fps, (640, 360))
    for number in range(seconds * fps):
        writer.write(_street(first + number / fps))
    writer.release()
    with open(path, "rb") as file:
        return file.read()


def _wav24(seconds: float, rate: int = 48_000) -> bytes:
    count = int(seconds * rate)
    wave = (np.sin(np.arange(count) * 2 * np.pi * 440 / rate) * 0.4 * (2**23 - 1)).astype(np.int32)
    body = b"".join(struct.pack("<i", int(value))[:3] * 2 for value in wave)
    form = struct.pack("<HHIIHHHHI", 0xFFFE, 2, rate, rate * 6, 6, 24, 22, 24, 3) + bytes.fromhex("0100000000001000800000aa00389b71")
    note = b"INFO" + b"ISFT" + struct.pack("<I", 8) + b"by hand\0"
    chunks = b"fmt " + struct.pack("<I", len(form)) + form + b"LIST" + struct.pack("<I", len(note)) + note + b"data" + struct.pack("<I", len(body)) + body
    return b"RIFF" + struct.pack("<I", 4 + len(chunks)) + b"WAVE" + chunks


def opencv_video(bench):
    bench.job("street-video", "media", _video(20, 25), frames=True, views=[{"at": 7.5}])
    bench.job("street-other-day", "media", _video(20, 25, first=100), frames=True)
    bench.job("sound-24-bit", "media", _wav24(2.5), views=[{"at": 1.2}])
    frame = Image.fromarray(cv2.cvtColor(_street(12), cv2.COLOR_BGR2RGB))

    def add(name, picture, quality=70):
        bench.job(f"street-{name}", "frame-fingerprint", jpeg(picture, quality))

    add("screenshot", frame.resize((426, 240)), 45)
    add("cropped", frame.crop((130, 60, 510, 330)).resize((640, 455)))
    phone = Image.new("RGB", (720, 1280), "black")
    phone.paste(frame.resize((720, 405)), (0, 430))
    ImageDraw.Draw(phone).text((20, 20), "14:33   invented phone", font=ImageFont.truetype("DejaVuSans.ttf", 26), fill="white")
    add("phone-screen", phone)
    add("brighter", frame.point(lambda value: min(255, int(value * 1.25 + 18))))
    add("mirrored", frame.transpose(Image.FLIP_LEFT_RIGHT))
