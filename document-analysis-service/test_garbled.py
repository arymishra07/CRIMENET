"""FIR printouts whose Hindi cannot be read from the file. All names and numbers here are made up."""
import time

import pytest
from PIL import Image

import analyze_ops
import garbled
from test_limits import analyze


def char(text, x0, top=10, width=6, height=10, font="Hindi"):
    return {"text": text, "fontname": font, "x0": x0, "top": top, "x1": x0 + width, "bottom": top + height}


def word(text, x0, x1, top=10, height=10):
    return {"text": text, "x0": x0, "top": top, "x1": x1, "bottom": top + height}


def pdf_without_letter_names(lines) -> bytes:
    """One page. "text" lines are plain English; "hidden" ones use a font that does not say which letters it draws."""
    stream = []
    for kind, value, x, y in lines:
        shown = f"({value})" if kind == "text" else "<" + "".join(f"{n:04x}" for n in value) + ">"
        stream.append(f"BT /{'F1' if kind == 'text' else 'F2'} 14 Tf {x} {y} Td {shown} Tj ET")
    content = "\n".join(stream).encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(content), content),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type0 /BaseFont /Hidden /Encoding /Identity-H /DescendantFonts [7 0 R] >>",
        b"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Hidden /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity)"
        b" /Supplement 0 >> /DW 600 /FontDescriptor 8 0 R >>",
        b"<< /Type /FontDescriptor /FontName /Hidden /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900"
        b" /Descent -200 /CapHeight 700 /StemV 80 >>",
    ]
    out, offsets = bytearray(b"%PDF-1.7\n"), []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer << /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, start)
    return bytes(out)


FORM = pdf_without_letter_names([
    ("text", "FIR No. 0042 Mobile 9876501234 and enough English to look like a good page", 40, 780),
    ("hidden", list(range(40, 60)), 40, 740),
])


def reads(monkeypatch, *lines):
    """The picture reader is replaced: it answers these words, given in points on the page."""
    scale = analyze_ops.OCR_DPI / 72
    asked = []

    def fake(image, timeout, languages=None, config=""):
        asked.append(languages)
        return [{**w, **{side: w[side] * scale for side in ("x0", "top", "x1", "bottom")}} for w in lines], 0.9

    monkeypatch.setattr(analyze_ops, "read_words", fake)
    return asked


def test_a_page_with_unreadable_letters_is_read_from_its_picture(client, headers, monkeypatch):
    reads(monkeypatch, word("शिकायतकर्ता", 40, 200, top=90, height=14))
    page = analyze(client, headers, FORM).json()["pages"][0]

    assert (page["pageClass"], page["confidence"]) == ("scan", 0.9)
    assert "शिकायतकर्ता" in page["text"] and "(cid:" not in page["text"]
    # The picture reader missed both numbers; the file itself has them.
    assert "0042" in page["text"] and "9876501234" in page["text"]


def test_an_ordinary_page_is_not_read_from_a_picture(client, headers, monkeypatch):
    asked = reads(monkeypatch)
    plain = pdf_without_letter_names([("text", "An ordinary English page with more than fifty letters on it, all readable", 40, 780)])
    page = analyze(client, headers, plain).json()["pages"][0]
    assert page["pageClass"] == "text" and asked == []


def test_one_odd_symbol_does_not_make_a_page_unreadable():
    assert not garbled.is_garbled([char("a", 0)] * 100 + [char("(cid:7)", 0)] * 2)
    assert garbled.is_garbled([char("a", 0)] * 100 + [char("(cid:7)", 0)] * 20)


def test_english_and_numbers_come_from_the_file_and_hindi_from_the_picture():
    chars = [char(c, 10 + 6 * i, font="English") for i, c in enumerate("9876501234")] + [char("(cid:9)", 100), char("क", 106)]
    merged = garbled.merge_words([word("9B7650l234", 10, 70), word("कमल", 100, 112)], chars, [])
    assert [w["text"] for w in merged] == ["9876501234", "कमल"]


def test_brackets_and_digits_of_a_broken_font_are_not_believed():
    chars = [char(c, 10 + 6 * i) for i, c in enumerate("303,2-")] + [char("(cid:9)", 100)]
    merged = garbled.merge_words([word("303(2)", 10, 46)], chars, [word("303,2-", 10, 46), word("77", 100, 106)])
    assert [w["text"] for w in merged] == ["303(2)"]


def test_a_cell_the_reader_passed_over_is_read_on_its_own(monkeypatch):
    calls = []

    def fake(image, timeout, languages=None, config=""):
        calls.append(image.size)
        if len(calls) == 1:
            return [], None
        # 20 pixels of white border, then the word.
        return [{"text": "मोहन", "x0": 30, "top": 30, "x1": 80, "bottom": 50}], 0.9

    monkeypatch.setattr(analyze_ops, "read_words", fake)
    rows = [[(50, 50, 150, 80), (150, 50, 250, 80)]]
    page = analyze_ops._read_garbled(
        Image.new("RGB", (1000, 1000), "white"), [rows], [char("(cid:5)", 60, top=60)], [], time.monotonic() + 30)
    assert page["text"] == "मोहन" and page["tables"] == [[["मोहन", ""]]]
    assert len(calls) == 2 and calls[1][0] < 400  # only the cell with letters in it, not the empty one


def test_words_become_lines_from_top_to_bottom_and_left_to_right():
    words = [word("second", 10, 40, top=30), word("line", 50, 70, top=9), word("first", 10, 40, top=11)]
    assert garbled.text_of(words) == "first line\nsecond"


def test_a_table_is_filled_from_the_words_in_each_cell():
    rows = [[(0, 0, 50, 30), (50, 0, 120, 30), None]]
    words = [word("1", 10, 16), word("Asha", 55, 80), word("Devi", 85, 110)]
    assert garbled.fill_table(rows, words) == [["1", "Asha Devi", None]]


@pytest.mark.parametrize("letters, languages", [
    ("नाम पता थाना", "eng+hin+mar"), ("નામ સરનામું", "eng+guj"), ("नाम નામ", None), ("Name", None),
])
def test_only_the_languages_on_the_page_are_asked_for(letters, languages):
    assert garbled.languages_of([char(c, 0) for c in letters]) == languages


def test_pages_are_read_side_by_side_and_come_back_in_order(client, headers, monkeypatch):
    from conftest import encoded

    def slow(image, timeout):
        time.sleep(0.4)
        return f"width {image.width}", 0.9, []

    monkeypatch.setattr(analyze_ops, "OCR_WORKERS", 4)
    monkeypatch.setattr(analyze_ops, "read_page", slow)
    sheets = [Image.new("RGB", (200 + 10 * i, 200), "white") for i in range(8)]
    scan = encoded(sheets[0], "PDF", save_all=True, append_images=sheets[1:], resolution=72.0)

    started = time.monotonic()
    pages = analyze(client, headers, scan).json()["pages"]
    assert time.monotonic() - started < 2.4  # one after another would take 3.2 s
    widths = [int(page["text"].split()[1]) for page in pages]
    assert widths == sorted(widths) and len(set(widths)) == 8
    assert [page["pageNumber"] for page in pages] == list(range(1, 9))


def test_a_failure_while_reading_one_page_is_reported(client, headers, monkeypatch):
    from fastapi import HTTPException

    def stuck(image, timeout, languages=None, config=""):
        raise HTTPException(504, "Reading the picture took too long")

    monkeypatch.setattr(analyze_ops, "read_words", stuck)
    assert analyze(client, headers, FORM).status_code == 504


def test_the_image_gives_each_page_one_core():
    import os
    with open(os.path.join(os.path.dirname(__file__), "Dockerfile")) as dockerfile:
        assert "OMP_THREAD_LIMIT=1" in dockerfile.read()
