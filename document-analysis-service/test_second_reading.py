"""The text in the file and the text on the page's picture, read apart from each other. Everything is made up."""
import shutil
import subprocess
import time

import pytest
from fastapi import HTTPException
from PIL import features

import analyze_ops
import limits
import second_reading
from garbled import missed_text
from made_pdf import made_pdf
from test_garbled import FORM, char, pdf_without_letter_names, word
from test_limits import SECRET, analyze
from test_ocr import LANGUAGES, indic_font, installed

real_ocr = pytest.mark.skipif(not LANGUAGES <= installed(), reason="Tesseract language packs are not installed")
hindi_ocr = pytest.mark.skipif(
    not (LANGUAGES <= installed() and indic_font() and features.check("raqm")), reason="no Hindi OCR, font or text shaping")

LETTER = [
    (50, 80, "Invoice R17 revision 2 issued to an invented supplier"),
    (50, 120, "Total amount payable 85,000.00 on 05/02/2025"),
    (50, 160, "Account 00912345678012 and mobile 9876501234"),
]
HINDI = [
    (50, 80, "FIR No. 0042 Year 2025"),
    (50, 120, "थाना नमूनापुर जिला काल्पनिकनगर"),
    (50, 160, "शिकायतकर्ता आशा देवी मोबाइल 9876501234"),
]


def read(data, password=None):
    return analyze_ops.analyze_pdf(data, password)["pages"]


def both(page):
    return page["fileReading"]["text"], page["pictureReading"]["text"]


def changed(lines, old, new):
    return [(x, top, text.replace(old, new)) for x, top, text in lines]


@real_ocr
def test_an_invisible_text_layer_that_says_the_same_is_read_twice():
    [page] = read(made_pdf({"picture": LETTER, "layer": LETTER}))
    assert page["notCompared"] is None and page["pageClass"] == "text"
    for text in both(page):
        assert all(value in text for value in ("85,000.00", "05/02/2025", "00912345678012", "9876501234"))
    [amount] = [w for w in page["pictureReading"]["words"] if w["text"] == "85,000.00"]
    [layer] = [w for w in page["fileReading"]["words"] if w["text"] == "85,000.00"]
    assert abs(amount["x0"] - layer["x0"]) < 6 and amount["top"] < 120 < amount["bottom"] + 6
    assert amount["confidence"] > 0.5


@real_ocr
def test_a_text_layer_that_says_something_else_stays_beside_the_picture():
    [page] = read(made_pdf({"picture": LETTER, "layer": changed(LETTER, "85,000.00", "25,000.00")}))
    file, picture = both(page)
    assert "25,000.00" in file and "85,000.00" not in file
    assert "85,000.00" in picture and "25,000.00" not in picture
    assert "25,000.00" in page["text"] and "85,000.00" not in page["text"]


@hindi_ocr
def test_hindi_and_english_on_one_page_are_read_from_both():
    [page] = read(made_pdf({"picture": HINDI, "layer": HINDI}))
    for text in both(page):
        assert "0042" in text and "9876501234" in text and "नमूनापुर" in text


@hindi_ocr
def test_a_scan_has_one_reading_and_a_place_for_each_word():
    [page] = read(made_pdf({"picture": HINDI}))
    assert (page["pageClass"], page["notCompared"]) == ("scan", "no_text")
    assert page["fileReading"]["text"] == ""
    [number] = [w for w in page["words"] if w["text"] == "0042"]
    assert set(number) == {"text", "x0", "top", "x1", "bottom"}
    assert 50 < number["x0"] < number["x1"] < 200 and 60 < number["top"] < number["bottom"] < 95


@real_ocr
def test_a_scanned_body_under_a_long_header_is_not_lost():
    header = [(50, 40, "Office of an invented police station, printed by the computer, page 1 of 1")]
    [page] = read(made_pdf({"printed": header, "picture": LETTER + [
        (50, 200, "The goods were handed over at the invented market"), (50, 240, "Nothing else was found there")]}))
    assert page["pageClass"] == "mixed" and page["notCompared"] is None
    assert "85,000.00" in page["text"] and page["text"].count("Office of an invented") == 1
    assert "85,000.00" not in page["fileReading"]["text"]
    assert page["text"].index("Office") < page["text"].index("Invoice R17")


@real_ocr
def test_a_place_nobody_can_read_is_not_made_up():
    [page] = read(made_pdf({"picture": LETTER, "layer": LETTER, "blurred": (150, 100, 420, 128)}))
    assert "85,000.00" in page["fileReading"]["text"]
    sure = [w["text"] for w in page["pictureReading"]["words"] if w["confidence"] >= 0.6]
    assert "9876501234" in sure and "85,000.00" not in sure


@real_ocr
@pytest.mark.skipif(not shutil.which("qpdf"), reason="qpdf is not installed")
def test_a_protected_file_is_compared_after_it_is_opened(tmp_path):
    plain, locked = tmp_path / "plain.pdf", tmp_path / "locked.pdf"
    plain.write_bytes(made_pdf({"picture": LETTER, "layer": LETTER}))
    subprocess.run(["qpdf", "--encrypt", SECRET, SECRET + "-owner", "256", "--", str(plain), str(locked)], check=True)
    [page] = read(locked.read_bytes(), SECRET)
    assert page["notCompared"] is None and all("85,000.00" in text for text in both(page))
    with pytest.raises(HTTPException) as refused:
        read(locked.read_bytes())
    assert (refused.value.status_code, refused.value.detail) == (423, "The PDF is locked with a password")


# Below, the picture reader is replaced, so these run without Tesseract.
PAGE = {"printed": LETTER}


@pytest.fixture
def reader(monkeypatch):
    monkeypatch.setattr(second_reading, "require_languages", lambda: None)

    def use(answer):
        monkeypatch.setattr(second_reading, "read_words", answer)
    return use


def test_a_page_that_ran_out_of_time_is_not_compared_and_the_others_are(reader, client, headers):
    calls = []

    def fake(image, timeout, languages=None, config=""):
        calls.append(timeout)
        if len(calls) == 1:
            raise HTTPException(504, "Reading the page took too long")
        return [], None

    reader(fake)
    response = analyze(client, headers, made_pdf(PAGE, PAGE, PAGE))
    assert response.status_code == 200
    pages = response.json()["pages"]
    assert sorted(str(page["notCompared"]) for page in pages) == ["None", "None", "time"]
    [late] = [page for page in pages if page["notCompared"]]
    assert late["pictureReading"] is None and "85,000.00" in late["text"]
    assert all(0 < timeout <= limits.COMPARE_PAGE_SECONDS for timeout in calls)


def test_when_the_time_for_the_file_is_up_the_rest_says_so(reader, monkeypatch):
    def slow(image, timeout, languages=None, config=""):
        time.sleep(0.5)
        return [], None

    reader(slow)
    monkeypatch.setattr(limits, "COMPARE_UNTIL_SECONDS", 1.5)
    monkeypatch.setattr(second_reading, "OCR_WORKERS", 1)
    pages = read(made_pdf(*[PAGE] * 8))
    assert pages[0]["notCompared"] is None and pages[-1]["notCompared"] == "time"
    assert all("85,000.00" in page["text"] for page in pages)


@pytest.mark.parametrize("problem, reason", [(HTTPException(503, "OCR is not configured"), "no_reader"), (RuntimeError("x"), "failed")])
def test_a_reader_that_fails_does_not_stop_the_file_from_being_read(reader, problem, reason):
    def broken(image, timeout, languages=None, config=""):
        raise problem

    reader(broken)
    [page] = read(made_pdf(PAGE))
    assert page["notCompared"] == reason and "85,000.00" in page["text"]


def test_a_page_with_unreadable_letters_keeps_the_picture_as_it_was_read(client, headers, monkeypatch):
    scale = analyze_ops.OCR_DPI / 72
    seen = {side: value * scale for side, value in (("x0", 91.5), ("top", 45), ("x1", 124), ("bottom", 65))}
    monkeypatch.setattr(analyze_ops, "read_words", lambda *args, **kwargs: ([{"text": "0O42", "confidence": 0.9, **seen}], 0.9))
    [page] = analyze(client, headers, FORM).json()["pages"]
    assert page["pictureReading"]["text"] == "0O42"
    assert "0042" in page["fileReading"]["text"] and "(cid:" not in page["fileReading"]["text"]
    assert "\ufffd" in page["fileReading"]["text"]
    assert page["notCompared"] is None and any(w["text"] == "0042" for w in page["words"])


def test_letters_of_a_broken_font_are_marked_not_guessed():
    chars = [char("क", 10), char("(cid:9)", 16), char("7", 22), char("8", 40, font="English")]
    assert [c["text"] for c in second_reading.believable(chars)] == ["\ufffd", "\ufffd", "\ufffd", "8"]
    whole = [char("क", 10), char("7", 22)]
    assert [c["text"] for c in second_reading.believable(whole)] == ["क", "7"]


def test_text_beside_the_layer_is_added_and_the_same_text_out_of_place_is_not():
    layer = [word("Total", 10, 40), word("85,000", 50, 90)]
    beside = [word(f"word{i}", 10 + 30 * i, 35 + 30 * i, top=60) for i in range(10)]
    assert [w["text"] for w in missed_text(layer, layer + beside)] == [w["text"] for w in beside]
    moved = [{**w, "top": w["top"] + 300, "bottom": w["bottom"] + 300} for w in beside]
    assert missed_text(layer + beside, layer + moved) == []
    assert missed_text(layer, layer + beside[:3]) == []  # a stamp, or marks taken for letters


def test_no_text_in_the_file_means_one_reading_only(monkeypatch):
    monkeypatch.setattr(analyze_ops, "read_page", lambda image, timeout: ("", None, []))
    [page] = read(made_pdf({}))
    assert page["notCompared"] == "no_text" and page["words"] == []
    plain = pdf_without_letter_names([("text", "short", 40, 780)])
    [page] = read(plain)
    assert page["notCompared"] is None and page["fileReading"]["text"] == "short"
