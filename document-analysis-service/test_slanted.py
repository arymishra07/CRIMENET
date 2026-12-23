"""A stamp or watermark across the page must not fall in between the letters of the lines below it. Everything is made up."""
import analyze_ops
import second_reading
from made_pdf import made_pdf
from slanted import without_slanted
from test_second_reading import LETTER, reader  # noqa: F401

STAMPED = {"printed": LETTER, "stamp": [(40, 200, "DUPLICATE COPY"), (240, 200, "DUPLICATE COPY")]}


def nothing_seen(image, timeout, languages=None, config=""):
    return [], None


def test_the_lines_under_a_stamp_stay_whole_and_the_stamp_is_kept_after_them(reader):  # noqa: F811
    reader(nothing_seen)
    [page] = analyze_ops.analyze_pdf(made_pdf(STAMPED), None)["pages"]
    assert page["text"].split("\n") == [text for _, _, text in LETTER] + ["DUPLICATE COPY"]
    assert page["fileReading"]["text"] == page["text"]
    assert "85,000.00" in [word["text"] for word in page["words"]]
    assert "".join(letter["text"] for letter in page["fileReading"]["slanted"]).split() == ["DUPLICATE", "COPYDUPLICATE", "COPY"]


def test_a_stamp_that_the_picture_shows_as_well_is_no_new_text(reader):  # noqa: F811
    [alone] = analyze_ops.analyze_pdf(made_pdf({"printed": LETTER}), None)["pages"]
    assert "slanted" not in alone["fileReading"]
    [plain] = analyze_ops.analyze_pdf(made_pdf(STAMPED), None)["pages"]
    pixels = analyze_ops.OCR_DPI / 72
    letters = [{**{side: letter[side] * pixels for side in ("x0", "top", "x1", "bottom")}, "text": f"seen{at}", "confidence": 0.9}
               for at, letter in enumerate(plain["fileReading"]["slanted"]) if letter["text"].strip()]
    assert len(letters) > second_reading.MIN_MISSED
    reader(lambda *_: (letters, 0.9))
    [page] = analyze_ops.analyze_pdf(made_pdf(STAMPED), None)["pages"]
    assert page["pageClass"] == "text" and page["pictureReading"]["words"]


class Page:
    def __init__(self, *matrices):
        self.chars = [{"object_type": "char", "text": "x", "matrix": matrix} for matrix in matrices]


def test_italics_a_page_a_little_askew_and_quarter_turns_are_no_stamp():
    page = Page((1, 0, 0.3, 1, 0, 0), (1, 0.05, -0.05, 1, 0, 0), (0, 1, -1, 0, 0, 0), (-1, 0, 0, -1, 0, 0))
    assert without_slanted(page) == (page, [])
