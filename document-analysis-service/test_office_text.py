"""Text and pictures of older and open Office documents. Every name is invented."""

import pytest

import office
from conftest import encoded, page_of_text, plain_font
from office_fixtures import blip, doc, odt, packed


@pytest.fixture
def ask(client, headers):
    def send(contents: bytes, status=200):
        response = client.post("/office-text", headers=headers, files={"file": ("document", contents, "application/octet-stream")})
        assert response.status_code == status, response.text[:300]
        return response.json()

    return send


@pytest.fixture
def no_reading(monkeypatch):
    """Reading pictures is slow and has its own tests; here only which ones are read."""
    asked = []
    monkeypatch.setattr(office, "analyze_image", lambda contents: asked.append(contents) or {
        "pages": [{"text": "RECEIPT 77", "confidence": 0.9, "pictureReading": {}}]})
    return asked


def picture(lines=("RECEIPT NUMBER 778899",)) -> bytes:
    return encoded(page_of_text(lines, plain_font(48), (1500, 300)))


def test_an_old_word_file_is_read_in_the_order_of_its_pieces(ask):
    text = ask(doc(["Statement of Ravi Testkar\r", "\u092e\u0947\u0930\u093e \u0928\u093e\u092e \u0930\u0935\u093f\r", "Name\x07Number\x07\x07Ravi\x079876500011\x07\x07The end\r"],
                   notes="\x02 see page 4\r", header="Police Station Testnagar\r"))
    assert text["kind"] == "doc" and text["pictures"] == []
    assert text["text"] == "Statement of Ravi Testkar\n\u092e\u0947\u0930\u093e \u0928\u093e\u092e \u0930\u0935\u093f\nName\tNumber\t\nRavi\t9876500011\t\nThe end\n"
    assert text["beside"] == [{"label": "Header or footer", "text": "Police Station Testnagar"}, {"label": "Footnote", "text": "see page 4"}]


def test_of_a_field_only_what_is_shown_is_kept(ask):
    text = ask(doc(["Write to \x13 HYPERLINK \"mailto:x\" \x14ravi@example.org\x15 or \x13 PAGE \x15call\x0b\x1e. A lone \x13 mark\r"]))["text"]
    assert text == "Write to ravi@example.org or call\n-. A lone  mark\n"


def test_pictures_of_an_old_word_file_are_taken_out_once(ask, no_reading):
    one, two = picture(), picture(("Second",))
    answer = ask(doc(["x\r"], data=blip(one) + b"\0" * 7 + blip(two) + blip(one) + blip(b"drawn" * 20, 0x3D4, 0xF01A)))
    assert no_reading == [one, two]
    assert [p["state"] for p in answer["pictures"]] == ["read", "read"] and answer["others"] == 1


def test_locked_damaged_and_foreign_files_have_their_own_sentence(ask):
    assert "password" in ask(doc(["x\r"], flags=0x0100), 422)["detail"]
    assert "damaged" in ask(doc(["x\r" * 3000])[:6000], 422)["detail"]
    assert "not a text document" in ask(packed({"other.xml": "<x/>"}), 422)["detail"]
    assert "not a text document" in ask(bytes(range(256)) * 20, 422)["detail"]


def test_a_rich_text_file(ask, no_reading):
    shown = picture()
    rtf = (rb"{\rtf1\ansi\ansicpg1252\deff0{\fonttbl{\f0\fcharset0 Arial;}{\f1\fcharset204 Arial Cyr;}}{\colortbl;\red0;}{\info{\author Nobody}}"
           rb"{\header Police Station Testnagar\par}\pard Statement\par\f0 caf\'e9 \f1\'cf\'f0\f0\par \u2352?\u-10179?\u-8704? end\par"
           rb"{\field{\*\fldinst HYPERLINK x}{\fldrslt shown}}\par a\cell b\cell\row {\*\unknown gone}"
           rb"{\*\shppict{\pict\pngblip " + shown.hex().encode() + rb"}}{\nonshppict{\pict\wmetafile8 00ff}}{\pict\emfblip 0102}\{x\}}")
    answer = ask(rtf)
    assert answer["text"] == "Statement\ncaf\u00e9 \u041f\u0440\n\u0930\U0001f600 end\nshown\na\tb\t\n{x}"
    assert answer["beside"] == [{"label": "Header or footer", "text": "Police Station Testnagar"}]
    assert no_reading == [shown] and answer["others"] == 1 and answer["cut"] is False
    assert ask(rtf[:rtf.index(b"end")])["cut"] is True


def test_an_open_document(ask, no_reading):
    body = ("<text:tracked-changes><text:p>struck out</text:p></text:tracked-changes><text:h>Statement</text:h><text:p>Ravi<text:s text:c='2'/>Testkar"
            "<office:annotation><text:p>ask again</text:p></office:annotation></text:p><table:table><table:table-row><table:table-cell><text:p>a</text:p></table:table-cell>"
            "<table:table-cell><text:p>b</text:p></table:table-cell></table:table-row></table:table>")
    answer = ask(odt(body, {"Pictures/10.png": picture(), "Pictures/2.png": picture(("Second",)), "Pictures/x.svm": b"drawn"}))
    assert answer["text"] == "Statement\nRavi  Testkar\na\tb\t\n" and answer["beside"] == [{"label": "Comment", "text": "ask again"}]
    assert no_reading == [picture(("Second",)), picture()] and answer["others"] == 1
    locked = odt("", {"META-INF/manifest.xml": "<m><encryption-data/></m>"})
    assert "password" in ask(locked, 422)["detail"]


def test_of_a_newer_word_file_only_the_pictures_are_taken(ask, no_reading):
    small = encoded(page_of_text((), plain_font(), (40, 40)))
    answer = ask(packed({"word/document.xml": "<w/>", "word/media/image1.png": small, "word/media/image2.png": picture(), "word/media/image3.emf": b"drawn"}))
    assert (answer["kind"], answer["text"], answer["others"]) == ("docx", None, 1)
    assert [p["state"] for p in answer["pictures"]] == ["small", "read"]


def test_not_more_pictures_than_the_limit_are_read(ask, no_reading, monkeypatch):
    monkeypatch.setattr(office.limits, "MAX_PICTURES_READ", 1)
    answer = ask(packed({"word/document.xml": "<w/>", "word/media/1.png": picture(), "word/media/2.png": picture(("b",))}))
    assert [p["state"] for p in answer["pictures"]] == ["read", "unread"]


def test_the_text_of_a_picture_is_read(ask):
    answer = ask(packed({"word/document.xml": "<w/>", "word/media/1.png": picture()}))
    assert "778899" in answer["pictures"][0]["text"] and answer["pictures"][0]["confidence"] > 0.5


def test_a_web_page_and_plain_text_under_the_name_of_a_document(ask):
    assert ask(b"<html><body><p>Statement</p><table><tr><td>a<td>b</table></body></html>")["text"] == "Statement\na\tb"
    assert ask("\u0930\u0935\u093f says".encode())["text"] == "\u0930\u0935\u093f says"
    word = "http://schemas.microsoft.com/office/word/2003/wordml"
    assert ask(f'<?xml version="1.0"?><w:wordDocument xmlns:w="{word}"><w:p><w:pPr><w:tabs><w:tab/></w:tabs></w:pPr><w:r><w:t>One</w:t></w:r></w:p></w:wordDocument>'.encode())["text"] == "One\n"
