"""Times inside a file, on files made on the spot. Every value is invented."""
import hashlib
import io
import zipfile

import pytest
from PIL import Image

from conftest import encoded

WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp", "TIFF": "image/tiff", "HEIF": "image/heic"}


@pytest.fixture
def ask(client, headers):
    def send(contents: bytes, mime: str, status=200):
        response = client.post("/file-times", headers=headers, files={"file": ("original", io.BytesIO(contents), mime)})
        assert response.status_code == status, response.text
        return response.json()

    return send


def picture(format="JPEG", main=None, details=None) -> bytes:
    if format == "TIFF":
        # Pillow leaves the details out of a TIFF when they come as `exif`.
        from PIL.TiffImagePlugin import ImageFileDirectory_v2

        tags = ImageFileDirectory_v2()
        for tag, value in {**(main or {}), **({0x8769: details} if details else {})}.items():
            tags[tag] = value
        return encoded(Image.new("RGB", (64, 48), "grey"), format, tiffinfo=tags)
    exif = Image.Exif()
    for tag, value in (main or {}).items():
        exif[tag] = value
    exif.get_ifd(0x8769).update(details or {})
    if format == "HEIF":
        import pillow_heif

        pillow_heif.register_heif_opener()
    return encoded(Image.new("RGB", (64, 48), "grey"), format, exif=exif)


def pdf(info: str) -> bytes:
    body, places = b"%PDF-1.4\n", []
    for number, text in enumerate(("<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[]/Count 0>>", f"<<{info}>>"), 1):
        places.append(len(body))
        body += f"{number} 0 obj{text}endobj\n".encode("latin-1")
    start = len(body)
    table = "xref\n0 4\n0000000000 65535 f \n" + "".join(f"{place:010} 00000 n \n" for place in places)
    return body + f"{table}trailer<</Size 4/Root 1 0 R/Info 3 0 R>>\nstartxref\n{start}\n%%EOF".encode()


def office(core) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as package:
        package.writestr("word/document.xml", "<w/>")
        if core is not None:
            package.writestr("docProps/core.xml", core)
    return out.getvalue()


def properties(created: str) -> str:
    return ('<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
            f'xmlns:dcterms="http://purl.org/dc/terms/"><dcterms:created>{created}</dcterms:created></cp:coreProperties>')


@pytest.mark.parametrize("format", FORMATS)
def test_a_picture_says_when_it_was_taken_and_names_no_zone_it_was_not_given(ask, format):
    contents = picture(format, {306: "2026:12:03 09:00:00"}, {36867: "2026:12:01 21:15:30"})
    answer = ask(contents, FORMATS[format])
    assert answer["sha256"] == hashlib.sha256(contents).hexdigest()
    assert answer["times"] == [
        {"kind": "TAKEN", "field": "EXIF DateTimeOriginal", "written": "2026:12:01 21:15:30", "local": "2026-12-01T21:15:30", "offset": None},
        {"kind": "CHANGED", "field": "EXIF DateTime", "written": "2026:12:03 09:00:00", "local": "2026-12-03T09:00:00", "offset": None},
    ]


def test_a_picture_with_a_zone_keeps_it(ask):
    taken = ask(picture(details={36867: "2026:12:01 21:15:30", 36881: "+05:30"}), "image/jpeg")["times"][0]
    assert (taken["local"], taken["offset"]) == ("2026-12-01T21:15:30", "+05:30")


@pytest.mark.parametrize("unset", ["0000:00:00 00:00:00", "    :  :     :  :  ", ""])
def test_an_unset_camera_clock_is_no_time(ask, unset):
    assert ask(picture(details={36867: unset}), "image/jpeg")["times"] == []


def test_a_picture_without_exif_has_no_time(ask):
    assert ask(encoded(Image.new("RGB", (9, 9))), "image/png")["times"] == []


def test_something_written_that_is_no_date_is_passed_on_and_not_dropped(ask):
    taken = ask(picture(details={36867: "2026:13:45 21:15:30"}), "image/jpeg")["times"][0]
    assert (taken["written"], taken["local"]) == ("2026:13:45 21:15:30", None)


@pytest.mark.parametrize("written, local, offset", [
    ("D:20261201211530+05'30'", "2026-12-01T21:15:30", "+05:30"),
    ("D:20261201211530Z", "2026-12-01T21:15:30", "+00:00"),
    ("D:20261201211530Z00'00'", "2026-12-01T21:15:30", "+00:00"),
    ("D:20261201211530-08'00", "2026-12-01T21:15:30", "-08:00"),
    ("D:20261201211530", "2026-12-01T21:15:30", None),
    ("D:202612012115", "2026-12-01T21:15:00", None),
    ("D:20261201", "2026-12-01", None),
    ("yesterday", None, None),
])
def test_a_pdf_says_when_it_was_made(ask, written, local, offset):
    answer = ask(pdf(f"/CreationDate({written})"), "application/pdf")["times"]
    assert answer == [{"kind": "CREATED", "field": "PDF CreationDate", "written": written, "local": local, "offset": offset}]


def test_a_pdf_without_dates_has_none_and_a_broken_one_is_an_error(ask):
    assert ask(pdf("/Title(Invented)"), "application/pdf")["times"] == []
    assert "could not be read" in ask(b"%PDF-1.4 this stops here", "application/pdf", 422)["detail"]


def test_a_word_document_says_when_it_was_made(ask):
    assert ask(office(properties("2026-12-01T15:45:30Z")), WORD)["times"] == [{
        "kind": "CREATED", "field": "document properties, created", "written": "2026-12-01T15:45:30Z",
        "local": "2026-12-01T15:45:30", "offset": "+00:00"}]
    assert ask(office(None), WORD)["times"] == []


@pytest.mark.parametrize("contents, mime", [
    (b"not a zip", WORD),
    (office("<broken"), WORD),
    (office('<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>'), WORD),
    (office(properties("2026" + " " * 1_100_000)), WORD),
    (b"\xff\xd8\xff not a picture", "image/jpeg"),
])
def test_a_failed_reading_is_an_error_and_never_no_time(ask, contents, mime):
    assert "could not be read" in ask(contents, mime, 422)["detail"]


def test_a_kind_without_a_reader_says_so_and_the_key_is_needed(ask, client):
    ask(b"a,b", "text/csv", 415)
    assert client.post("/file-times", files={"file": ("x", b"a", "image/png")}).status_code in (401, 403)
