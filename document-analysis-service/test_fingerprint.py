import io

import pytest
from PIL import Image, ImageDraw

from conftest import encoded, page_of_text, plain_font


def scene(seed: int, size=(900, 600)) -> Image.Image:
    """An invented picture: overlapping shapes whose places follow from the seed."""
    image = Image.new("RGB", size, (120, 140, 160))
    draw = ImageDraw.Draw(image)
    value = seed
    for _ in range(60):
        value = (value * 1103515245 + 12345) % 2**31
        x, y = value % size[0], (value >> 8) % size[1]
        shade = (value >> 4) % 256
        draw.ellipse((x - 90, y - 70, x + 90, y + 70), fill=(shade, 255 - shade, (shade * 7) % 256))
    return image


@pytest.fixture
def fingerprint(client, headers):
    def ask(contents: bytes, status=200):
        response = client.post("/picture-fingerprint", headers=headers, files={"file": ("p", io.BytesIO(contents), "image/png")})
        assert response.status_code == status
        return response.json().get("fingerprint")

    return ask


def bits_between(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def test_a_smaller_or_recompressed_copy_stays_close_and_another_picture_does_not(fingerprint):
    original = fingerprint(encoded(scene(1)))
    assert len(original) == 64
    assert bits_between(original, fingerprint(encoded(scene(1).resize((450, 300)), "JPEG", quality=40))) <= 26
    assert bits_between(original, fingerprint(encoded(scene(2)))) > 60


def test_a_turned_phone_photo_is_compared_upright(fingerprint):
    turned = scene(1).rotate(90, expand=True)
    exif = Image.Exif()
    exif[0x0112] = 6
    assert bits_between(fingerprint(encoded(scene(1))), fingerprint(encoded(turned, "JPEG", quality=95, exif=exif))) <= 26


def test_a_logo_on_white_an_empty_page_and_a_tiny_picture_have_none(fingerprint):
    logo = Image.new("RGB", (1000, 1400), "white")
    ImageDraw.Draw(logo).ellipse((60, 60, 220, 220), fill="navy")
    assert fingerprint(encoded(logo)) is None
    assert fingerprint(encoded(Image.new("RGB", (800, 800), "white"))) is None
    assert fingerprint(encoded(page_of_text(["Delta Paper Works"], plain_font()))) is None
    assert fingerprint(encoded(scene(1).resize((60, 40)))) is None


def test_it_needs_the_key_and_a_picture(client, fingerprint):
    assert client.post("/picture-fingerprint", files={"file": ("p", b"x", "image/png")}).status_code in (401, 403)
    fingerprint(b"not a picture", 400)
