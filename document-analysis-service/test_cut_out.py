"""The cut-out of one field shows that field, and never the page around it. On a PDF made here."""
import hashlib
import io

import pytest
from fastapi import HTTPException
from PIL import Image, ImageDraw

import cut_out
import render
from test_pages import make_pdf


@pytest.fixture
def ask(monkeypatch, client, headers):
    def send(data: bytes, **body):
        monkeypatch.setattr(render, "_fetch_from_s3", lambda key: data)
        return client.post("/cut-out", json=body, headers=headers)
    return send


def picture_of(answer) -> Image.Image:
    assert answer.status_code == 200, answer.text
    return Image.open(io.BytesIO(answer.content))


def test_a_field_of_a_pdf_is_cut_out_and_the_rest_stays(ask):
    pdf = make_pdf([(["FIR No. 0042"], 0)])  # written at 72 points from the left, 92 from the top
    found = picture_of(ask(pdf, storageKey="a.pdf", page=1, rect=[72, 82, 145, 94]))
    assert found.width < 400 and found.height < 80
    assert found.getextrema()[0] < 100  # there is print on it
    # The same size of place where nothing is printed is blank: the cut is where it was asked for.
    blank = picture_of(ask(pdf, storageKey="a.pdf", page=1, rect=[72, 482, 145, 494]))
    assert blank.getextrema()[0] > 250


def test_a_place_on_a_photograph_is_in_its_own_pixels(ask):
    photo = Image.new("RGB", (1000, 1400), "white")
    ImageDraw.Draw(photo).rectangle((500, 700, 560, 720), fill="black")
    out = io.BytesIO()
    photo.save(out, format="PNG")
    found = picture_of(ask(out.getvalue(), storageKey="a.png", page=1, rect=[500, 700, 560, 720]))
    assert found.size[0] < 160 and found.getextrema() == (0, 255)


def test_other_bytes_than_those_received_are_not_cut(ask):
    pdf, rect = make_pdf([(["FIR No. 0042"], 0)]), [72, 82, 145, 94]
    assert ask(pdf, storageKey="a.pdf", sha256="0" * 64, page=1, rect=rect).status_code == 409
    assert ask(pdf, storageKey="a.pdf", sha256=hashlib.sha256(pdf).hexdigest(), page=1, rect=rect).status_code == 200


def test_most_of_a_page_is_refused(ask):
    pdf = make_pdf([(["FIR No. 0042"], 0)])
    assert ask(pdf, storageKey="a.pdf", page=1, rect=[10, 10, 600, 500]).status_code == 413


@pytest.mark.parametrize("rect", [[10, 10, 5, 20], [10, 10, 20], "all", [9000, 9000, 9100, 9100], [0, 0, float("1e999"), 5]])
def test_what_is_no_place_is_refused(monkeypatch, rect):
    pdf = make_pdf([(["FIR No. 0042"], 0)])
    monkeypatch.setattr(render, "_fetch_from_s3", lambda key: pdf)
    with pytest.raises(HTTPException) as refused:
        cut_out.cut_out({"storageKey": "a.pdf", "page": 1, "rect": rect}, "")
    assert refused.value.status_code == 400


def test_a_page_that_is_not_there_and_a_caller_without_the_key_are_refused(ask, client):
    pdf = make_pdf([(["FIR No. 0042"], 0)])
    assert ask(pdf, storageKey="a.pdf", page=2, rect=[72, 82, 145, 94]).status_code == 404
    assert client.post("/cut-out", json={}).status_code == 401
