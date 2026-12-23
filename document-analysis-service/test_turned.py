"""Scans that lie on their side or upside down, and pictures nobody can read. All contents invented."""
import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFilter

from conftest import encoded
from made_pdf import _picture, made_pdf
from test_ocr import real_ocr
from turned import TURNS, is_blank, turn_boxes

ENGLISH = [(50, 70 + 24 * at, line) for at, line in enumerate((
    "Statement of account of the invented shop", "Receipt TC-90817 of 14 March 2026", "Sand and gravel for the canal road, nine loads",
    "Total amount paid INR 38,460.00", "The driver left the yard at nine in the evening", "Signed by the manager of the yard"))]
HINDI = [(50, 70 + 24 * at, line) for at, line in enumerate((
    "दिनांक 14 मार्च 2026 को रात करीब नौ बजे दुकान बंद थी", "तभी एक सफेद गाड़ी आकर रुकी और दो आदमी उतरे", "मोबाइल नंबर 9876543210 से फोन आया था",
    "शोर सुनकर मोहल्ले के लोग आ गए और वे भाग गए", "मेरा इलाज सरकारी अस्पताल में हुआ"))]


def sheet(lines) -> Image.Image:
    import io
    return Image.open(io.BytesIO(_picture(lines, None))).convert("RGB")


def lying(image: Image.Image, clockwise: int) -> Image.Image:
    return image.transpose(TURNS[clockwise]) if clockwise else image


def noisy(image: Image.Image, light: float, blur: float, grain: float) -> Image.Image:
    pixels = np.asarray(image.filter(ImageFilter.GaussianBlur(blur)), dtype=float) * light
    return Image.fromarray(np.clip(pixels + np.random.default_rng(7).normal(0, grain, pixels.shape), 0, 255).astype("uint8"))


def pdf_of(image: Image.Image, printed=()) -> bytes:
    """One page that holds nothing but this picture, and a printed line where one is given."""
    data, width, height = encoded(image, "JPEG", quality=92), image.width * 72 / 200, image.height * 72 / 200
    drawing = f"q {width} 0 0 {height} 0 0 cm /P Do Q\n" + "".join(f"BT /F 10 Tf {x} {height - top} Td ({text}) Tj ET\n" for x, top, text in printed)
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %f %f] /Contents 5 0 R /Resources << /XObject << /P 4 0 R >> /Font << /F 6 0 R >> >> >>" % (width, height),
        b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n%s\nendstream"
        % (image.width, image.height, len(data), data),
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(drawing), drawing.encode()), b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = bytearray(b"%PDF-1.7\n"), []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    start = len(out)
    out += b"xref\n0 7\n0000000000 65535 f \n" + b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    return bytes(out + b"trailer << /Size 7 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % start)


def read(client, headers, contents: bytes, kind="application/pdf") -> dict:
    response = client.post("/analyze", headers=headers, files={"file": ("a", contents, kind)})
    assert response.status_code == 200, response.text
    return response.json()["pages"][0]


def box_of(page: dict, text: str) -> dict:
    return next(word for word in page["words"] if word["text"] == text)


@real_ocr
@pytest.mark.parametrize("clockwise", [90, 180, 270])
@pytest.mark.parametrize("lines, words", [(ENGLISH, ("TC-90817", "38,460.00", "gravel")), (HINDI, ("9876543210", "सफेद", "अस्पताल"))], ids=["English", "Hindi"])
def test_a_scan_that_lies_wrong_is_read_the_right_way_and_says_so(client, headers, lines, words, clockwise):
    upright, page = read(client, headers, pdf_of(sheet(lines))), read(client, headers, pdf_of(lying(sheet(lines), clockwise)))
    assert all(word in page["text"] for word in words)
    assert page["turned"] == 360 - clockwise and page["rotation"] == 360 - clockwise
    assert page["notCompared"] == "no_text" and "turned" not in upright and upright["rotation"] == 0
    # Size and places are those of the page once it is turned.
    assert (page["width"], page["height"]) == pytest.approx((upright["width"], upright["height"]), abs=1)
    there, here = box_of(upright, words[0]), box_of(page, words[0])
    assert [here[side] for side in ("x0", "top", "x1", "bottom")] == pytest.approx([there[side] for side in ("x0", "top", "x1", "bottom")], abs=3)


@real_ocr
def test_a_photograph_that_lies_wrong_is_read_the_right_way(client, headers):
    page = read(client, headers, encoded(lying(sheet(ENGLISH), 180)), "image/png")
    assert "TC-90817" in page["text"] and "38,460.00" in page["text"]
    assert (page["turned"], page["rotation"]) == (180, 180)


@real_ocr
@pytest.mark.parametrize("kind", ["application/pdf", "image/png"])
def test_a_dark_noisy_photograph_says_that_it_could_not_be_read(client, headers, kind):
    dark = noisy(sheet(ENGLISH), 0.12, 4, 60)
    page = read(client, headers, pdf_of(dark) if kind == "application/pdf" else encoded(dark), kind)
    assert (page["notCompared"], page["text"], page["words"], page["pictureReading"]) == ("unreadable", "", [], None)


@real_ocr
def test_blank_paper_is_blank_and_not_unreadable(client, headers):
    paper = noisy(Image.new("RGB", (1654, 2339), (236, 233, 225)), 1, 0, 4)
    page = read(client, headers, pdf_of(paper))
    assert (page["notCompared"], page["text"], page["words"]) == ("no_text", "", [])


@real_ocr
def test_a_printed_header_over_a_scan_that_lies_upside_down_adds_no_nonsense(client, headers):
    header = [(60, 40, "Printed by the computer of the invented office on 14 March 2026, copy for the file")]
    page = read(client, headers, pdf_of(lying(sheet(ENGLISH), 180), header))
    assert page["text"].startswith("Printed by the computer") and len(page["text"].splitlines()) == 1
    assert page["notCompared"] == "unreadable"


def test_paper_with_a_word_on_it_is_not_blank():
    paper = Image.new("L", (1654, 2339), 240)
    assert is_blank(paper)
    ImageDraw.Draw(paper).rectangle((300, 300, 420, 340), fill=60)
    assert not is_blank(paper)
    assert not is_blank(Image.new("L", (1654, 2339), 40))


def test_boxes_turn_with_the_page():
    word = {"text": "a", "x0": 10, "top": 20, "x1": 40, "bottom": 30}
    sides = lambda turn: [turn_boxes([word], turn, 200, 100)[0][side] for side in ("x0", "top", "x1", "bottom")]
    assert sides(90) == [70, 10, 80, 40]
    assert sides(180) == [160, 70, 190, 80]
    assert sides(270) == [20, 160, 30, 190]
