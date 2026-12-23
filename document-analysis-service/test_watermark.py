import io
import pathlib
import sys

import numpy as np
import pytest
from PIL import Image

from conftest import encoded, page_of_text, plain_font

PAYLOAD = "abcdef1234567890" + "0" * 16  # the server sends more than the 16 characters used


def embed(client, headers, data, payload=PAYLOAD):
    return client.post("/watermark/embed", headers=headers, data={"payload": payload},
                       files={"file": ("copy.png", data, "image/png")})


def trace(client, headers, data):
    return client.post("/watermark/trace", headers=headers, files={"file": ("copy.png", data, "image/png")})


def test_the_library_is_a_listed_dependency():
    listed = pathlib.Path(__file__).with_name("requirements.txt").read_text()
    assert "invisible-watermark" in listed


@pytest.mark.parametrize("picture", [
    Image.new("RGB", (800, 1000), "white"),
    Image.new("RGB", (200, 200), "white"),
    Image.new("RGB", (512, 512), "black"),
    Image.new("RGB", (512, 512), (255, 0, 0)),
    page_of_text(["Statement recorded on 12-05-2023."] * 4, plain_font(), (1240, 1754)),
    # Soft shading in muted colours, as in an out-of-focus photograph.
    Image.fromarray(np.random.default_rng(2).integers(70, 180, (8, 11, 3), dtype=np.uint8)).resize(
        (600, 400), Image.BICUBIC),
], ids=["white", "small-white", "black", "red", "document", "soft-photo"])
def test_a_delivered_copy_carries_a_mark_that_can_be_read_back(client, headers, picture):
    response = embed(client, headers, encoded(picture))
    assert response.status_code == 200
    assert response.headers["X-Watermark-Applied"] == "dwtDct"
    assert Image.open(io.BytesIO(response.content)).size == picture.size
    assert trace(client, headers, response.content).json()["payload"] == PAYLOAD[:16]


def refused(response, original: bytes):
    assert response.status_code >= 400
    assert response.content != original
    assert "X-Watermark-Applied" not in response.headers


def test_nothing_is_delivered_without_the_library(client, headers, monkeypatch):
    monkeypatch.setitem(sys.modules, "imwatermark", None)
    monkeypatch.setitem(sys.modules, "imwatermark.dwtDctSvd", None)
    original = encoded(Image.new("RGB", (400, 400), "white"))
    response = embed(client, headers, original)
    refused(response, original)
    assert response.status_code == 503
    assert "not configured" in response.json()["detail"].lower()
    assert trace(client, headers, original).status_code == 503


def test_nothing_is_delivered_when_the_mark_does_not_read_back(client, headers, monkeypatch):
    import watermark_ops

    monkeypatch.setattr(watermark_ops, "_read_mark", lambda codec, pixels: b"\0" * 8)
    original = encoded(Image.new("RGB", (400, 400), "white"))
    response = embed(client, headers, original)
    refused(response, original)
    assert response.status_code == 422


@pytest.mark.parametrize("original", [
    encoded(Image.new("RGB", (48, 48), "white")),
    b"%PDF-1.4 not a picture",
    encoded(Image.new("RGB", (300, 300), "white"), "TIFF", save_all=True,
            append_images=[Image.new("RGB", (300, 300), "black")]),
], ids=["too-small", "not-a-picture", "several-pages"])
def test_what_cannot_be_marked_is_refused(client, headers, original):
    refused(embed(client, headers, original), original)


def test_a_payload_that_is_not_hex_is_refused(client, headers):
    original = encoded(Image.new("RGB", (400, 400), "white"))
    refused(embed(client, headers, original, payload="not hex"), original)


def test_a_turned_photograph_is_marked_the_right_way_up(client, headers):
    picture = Image.fromarray(np.random.default_rng(1).integers(40, 200, (400, 600, 3), dtype=np.uint8))
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate a quarter turn to view
    response = embed(client, headers, encoded(picture, "JPEG", exif=exif))
    assert Image.open(io.BytesIO(response.content)).size == (400, 600)
