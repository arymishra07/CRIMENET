"""Pictures as phones and scanners make them, and long texts: shown the right way up, whole, and soon."""
import hashlib
import io
import time
from unittest.mock import patch

import numpy as np
import pytest
from PIL import Image

import limits
import text_page
from conftest import encoded
from render import _crop_photo, _overlay_watermark, _rasterize_page

NAME = "Officer Example | officer@example.invalid | Station | 2026-12-23 06:00:00 UTC | SID:abcdef12 IP:12345678"


def show(data, page=1, kind="image/jpeg", dpi=150):
    return _rasterize_page(data, kind, page, dpi)


def turned(flag):
    exif = Image.Exif()
    exif[0x0112] = flag
    return exif


def photo(width, height):
    soft = np.random.default_rng(3).integers(40, 210, (height // 40, width // 40, 3), dtype=np.uint8)
    return Image.fromarray(soft).resize((width, height), Image.Resampling.BICUBIC)


@pytest.mark.parametrize("flag,corner", [(1, (0, 0)), (6, (1, 0)), (3, (1, 1)), (8, (0, 1))])
def test_a_phone_photo_is_shown_upright(flag, corner):
    picture = Image.new("RGB", (400, 300), "white")
    picture.paste((0, 0, 200), (0, 0, 80, 80))
    seen = show(encoded(picture, "JPEG", exif=turned(flag)))
    assert (seen.width < seen.height) == (flag in (6, 8))
    x, y = (seen.width - 20 if corner[0] else 20), (seen.height - 20 if corner[1] else 20)
    assert seen.getpixel((x, y))[2] > 150 > seen.getpixel((x, y))[0]


def test_a_large_photo_is_drawn_and_marked_in_seconds():
    data = encoded(photo(4000, 3000), "JPEG", quality=92)
    started = time.monotonic()
    out = io.BytesIO()
    _overlay_watermark(show(data), NAME).save(out, "PNG", compress_level=1)
    assert time.monotonic() - started < 5
    assert 1900 < Image.open(out).width <= 4000


def test_a_photo_of_108_megapixels_is_shown_and_cut_at_the_right_place():
    picture = Image.new("RGB", (12_000, 9_000), "white")
    picture.paste((200, 0, 0), (8_000, 4_000, 9_000, 5_000))
    data = encoded(picture, "JPEG")
    seen = show(data)
    assert seen.width * seen.height <= 5_100_000
    middle = _crop_photo(data, [8_000, 4_000, 9_000, 5_000])
    assert middle.getpixel((middle.width // 2, middle.height // 2))[0] > 150 > middle.getpixel((middle.width // 2, middle.height // 2))[1]


def test_a_long_picture_of_a_chat_stays_wide_enough_to_read():
    assert show(encoded(Image.new("RGB", (1080, 18_000), "white"))).width >= 1000


def test_a_picture_beyond_every_limit_is_refused_with_its_size():
    with pytest.raises(Exception) as refused:
        limits.open_image(encoded(Image.new("1", (40_000, 100))))
    assert refused.value.status_code == 413 and "40000 by 100" in refused.value.detail


def test_every_page_of_a_scan_is_shown():
    pages = [Image.new("RGB", (300, 400), colour) for colour in ("red", "lime", "blue")]
    data = encoded(pages[0], "TIFF", save_all=True, append_images=pages[1:])
    assert [show(data, page).getpixel((50, 50)) for page in (1, 2, 3)] == [(255, 0, 0), (0, 255, 0), (0, 0, 255)]
    with pytest.raises(Exception) as refused:
        show(data, 4)
    assert refused.value.detail == "This file has 3 pages. There is no page 4."


def test_other_pictures_have_one_page_whatever_they_hold():
    frames = [Image.new("P", (90, 90), n) for n in range(3)]
    data = encoded(frames[0], "GIF", save_all=True, append_images=frames[1:])
    assert show(data, 1).width > 0
    with pytest.raises(Exception, match=r"404|1 page"):
        show(data, 2)


@pytest.mark.parametrize("mode,kind", [("1", "TIFF"), ("L", "BMP"), ("CMYK", "JPEG"), ("CMYK", "TIFF"), ("P", "PNG"), ("LA", "PNG"), ("RGB", "HEIF")])
def test_pictures_of_every_make_come_out_in_plain_colours(mode, kind):
    seen = show(encoded(Image.new(mode, (200, 100)), kind))
    assert (seen.mode, seen.width > seen.height) == ("RGB", True)


def test_grey_in_sixteen_bits_is_not_burnt_out():
    ramp = np.tile(np.linspace(0, 40_000, 400, dtype=np.uint16), (100, 1))
    seen = np.asarray(show(encoded(Image.fromarray(ramp), "TIFF")).convert("L"), dtype=int)
    assert seen[:, 5].mean() < 20 and seen[:, -5].mean() > 235 and 100 < seen[:, seen.shape[1] // 2].mean() < 155


def test_clear_parts_are_shown_on_white():
    assert show(encoded(Image.new("RGBA", (100, 100), (0, 0, 0, 0)))).getpixel((10, 10)) == (255, 255, 255)


def lines(text, kind="text/plain"):
    text_page._kept.clear()
    return text_page.lines_of(text if isinstance(text, bytes) else text.encode(), kind == "application/json", 150)


def test_a_long_chat_is_laid_out_once_and_in_seconds():
    chat = "".join(f"{n % 28 + 1:02d}/11/26, {n % 24:02d}:{n % 60:02d} - Person {n % 7}: message {n} about नमस्ते the delivery\n" for n in range(16_000)).encode()
    assert len(chat) > 1_000_000
    text_page._kept.clear()
    started = time.monotonic()
    with patch.object(text_page, "_wrap", side_effect=text_page._wrap) as laid_out:
        first, second = show(chat, 1, "text/plain"), show(chat, 2, "text/plain")
    assert laid_out.call_count == 1 and time.monotonic() - started < 5
    assert first.tobytes() != second.tobytes()


def test_one_endless_word_is_cut_and_nothing_is_lost():
    started = time.monotonic()
    found = lines("x" * 500_000).lines
    assert "".join(found) == "x" * 500_000 and time.monotonic() - started < 5
    assert len({len(line) for line in found[:-1]}) == 1


@pytest.mark.parametrize("data", [
    "date,नाम\n1,रमेश".encode("utf-16"), "date,name\n1,Ramesh".encode("utf-16-le"), "date,name\n1,Ramesh".encode("utf-16-be"),
    "date,नाम\n1,रमेश".encode("utf-8-sig")], ids=["marked", "little", "big", "utf-8"])
def test_text_in_two_bytes_for_each_letter_is_read(data):
    found = lines(data).lines
    assert found[0].startswith("date,") and "\x00" not in "".join(found)


def test_the_scripts_of_india_have_their_fonts():
    runs = dict((font, run) for run, font in text_page._runs("Name नाम નામ நாமம் end"))
    assert set(runs) == {"DejaVuSans.ttf", "NotoSansDevanagari-Regular.ttf", "NotoSansGujarati-Regular.ttf", "NotoSansTamil-Regular.ttf"}
    fonts = text_page.Fonts(20)
    assert all(fonts[font].getname()[0].replace(" ", "") == font.split("-")[0].replace(".ttf", "") for font in runs)


def test_a_json_file_nested_without_end_is_shown_as_it_is():
    deep = b"[" * 100_000
    assert text_page.readable_json(deep) == deep


def test_only_a_few_files_are_kept():
    text_page._kept.clear()
    for n in range(9):
        text_page.lines_of(f"file {n}".encode(), False, 150)
    assert len(text_page._kept) == text_page.KEPT_FILES
    assert hashlib.sha256(b"file 8").hexdigest() in {key[0] for key in text_page._kept}
