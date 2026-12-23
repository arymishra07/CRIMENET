"""Page count, physical page numbers and word places, on a PDF made here."""
from io import BytesIO
from unittest.mock import patch

import pytest
from fastapi import HTTPException

import analyze_ops
from render import _rasterize_page

UPRIGHT = "1 0 0 1 72 700"
# On a page turned by 90 degrees the text is written sideways, so that it is shown upright.
SIDEWAYS = "0 1 -1 0 100 72"


def make_pdf(pages: list) -> bytes:
    """`pages` is a list of (lines, rotation). An empty list of lines is a blank page."""
    objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for lines, rotation in pages:
        place = SIDEWAYS if rotation else UPRIGHT
        stream = "".join(f"BT /F1 12 Tf {place} Tm ({line}) Tj ET\n" for line in lines)
        objects.append(f"<< /Length {len(stream)} >>\nstream\n{stream}endstream")
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate {rotation} "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {len(objects)} 0 R >>"
        )
        kids.append(f"{len(objects)} 0 R")
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"

    out, offsets = BytesIO(), []
    out.write(b"%PDF-1.4\n")
    for number, body in enumerate(objects, start=1):
        offsets.append(out.tell())
        out.write(f"{number} 0 obj\n{body}\nendobj\n".encode("latin-1"))
    xref = out.tell()
    out.write(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    out.write("".join(f"{offset:010d} 00000 n \n" for offset in offsets).encode())
    out.write(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode())
    return out.getvalue()


FILE = make_pdf([
    (["Invoice R17 revision 2 issued to an invented supplier for invented goods"], 0),
    ([], 0),
    (["Delivery note for the same invented goods, with no amount written on it"], 0),
    (["Total amount payable on this invented invoice is INR 85,000 only"], 90),
])


@pytest.fixture(scope="module")
def pages():
    # A blank page is offered to the picture reader, which finds nothing on it.
    with patch.object(analyze_ops, "read_page", return_value=("", None, [])):
        result = analyze_ops.analyze_pdf(FILE, None)
    assert result["totalPages"] == 4
    return result["pages"]


def test_blank_pages_are_counted_and_numbers_stay_physical(pages):
    assert [page["pageNumber"] for page in pages] == [1, 2, 3, 4]
    assert pages[1]["text"] == ""
    assert "85,000" in pages[3]["text"]


def test_a_word_has_its_place_on_the_page_as_it_is_shown(pages):
    page = pages[3]
    assert (page["rotation"], page["width"], page["height"]) == (90, 792, 612)
    [amount] = [word for word in page["words"] if word["text"] == "85,000"]
    assert 72 < amount["x0"] < amount["x1"] < 792
    assert 80 < amount["top"] < amount["bottom"] < 110
    assert amount["x1"] - amount["x0"] > amount["bottom"] - amount["top"]  # it reads across


def test_a_page_outside_the_file_is_not_drawn():
    assert _rasterize_page(FILE, "application/pdf", 4, 72).size == (792, 612)
    for number in (0, 5):
        with pytest.raises(HTTPException) as refused:
            _rasterize_page(FILE, "application/pdf", number, 72)
        assert refused.value.status_code == 404
        assert "4 pages" in refused.value.detail


def test_text_and_pictures_refuse_a_page_they_do_not_have():
    picture = BytesIO()
    from PIL import Image
    Image.new("RGB", (40, 40), "white").save(picture, format="PNG")
    for data, kind in ((b"one short line", "text/plain"), (picture.getvalue(), "image/jpeg")):
        assert _rasterize_page(data, kind, 1, 72)
        with pytest.raises(HTTPException) as refused:
            _rasterize_page(data, kind, 2, 72)
        assert refused.value.status_code == 404
