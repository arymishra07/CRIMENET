"""
Draws a page of a plain-text evidence file, so it can be watermarked like a scan.
Each script is drawn with its own font, run by run, because one font does not hold them all.
"""
import hashlib
import json
import threading
from collections import OrderedDict
from dataclasses import dataclass

from PIL import Image, ImageDraw, ImageFont

PAGE_WIDTH_IN, PAGE_HEIGHT_IN, MARGIN_IN = 8.27, 11.69, 0.7
FONT_PT = 11
LATIN_FONT = "DejaVuSans.ttf"
# First and last letter of a script, and the font that holds it.
SCRIPTS = [(first, last, f"NotoSans{name}-Regular.ttf") for first, last, name in (
    ("\u0900", "\u097f", "Devanagari"), ("\u0980", "\u09ff", "Bengali"), ("\u0a00", "\u0a7f", "Gurmukhi"), ("\u0a80", "\u0aff", "Gujarati"),
    ("\u0b00", "\u0b7f", "Oriya"), ("\u0b80", "\u0bff", "Tamil"), ("\u0c00", "\u0c7f", "Telugu"), ("\u0c80", "\u0cff", "Kannada"),
    ("\u0d00", "\u0d7f", "Malayalam"))]
JOINERS = "\u200c\u200d"   # they belong to the letters around them
KEPT_FILES, KEPT_LINES = 4, 1_000_000


def _decode(data: bytes) -> str:
    """Also the two bytes for each letter in which Excel and Notepad save "Unicode text", with or without the mark for it."""
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", errors="replace")
    start = data[:512]
    if start.count(0) > len(start) * 0.4:
        return data.decode("utf-16-le" if start[1::2].count(0) > start[::2].count(0) else "utf-16-be", errors="replace")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")


def readable_json(data: bytes) -> bytes:
    """A JSON export laid out one field per line, so a file saved on one line can be read on a page."""
    try:
        parsed = json.loads(_decode(data))
    except (ValueError, RecursionError):
        return data
    return json.dumps(parsed, indent=2, ensure_ascii=False).encode("utf-8", errors="replace")


def _font_of(char: str) -> str:
    return next((font for first, last, font in SCRIPTS if first <= char <= last), LATIN_FONT)


def _runs(line: str):
    """The line cut where the script changes, each piece with its font. Spaces stay with the run they follow."""
    if line.isascii():
        if line:
            yield line, LATIN_FONT
        return
    start, font = 0, LATIN_FONT
    for i, char in enumerate(line):
        if char == " " or char in JOINERS:
            continue
        kind = _font_of(char)
        if kind != font:
            if i > start:
                yield line[start:i], font
            start, font = i, kind
    if start < len(line):
        yield line[start:], font


class Fonts:
    """The fonts at one size, and how wide each word is. A long file repeats most of its words, so each is measured once."""

    def __init__(self, size: int):
        self.size, self.fonts, self.widths = size, {}, {}

    def __getitem__(self, name: str):
        if name not in self.fonts:
            try:
                self.fonts[name] = ImageFont.truetype(name, self.size)
            except OSError:
                self.fonts[name] = ImageFont.load_default(self.size)
        return self.fonts[name]

    def width(self, word: str) -> float:
        known = self.widths.get(word)
        if known is None:
            known = sum(self[font].getlength(run) for run, font in _runs(word))
            if len(self.widths) < 200_000:
                self.widths[word] = known
        return known


def _pieces(word: str, fonts: Fonts, limit: int):
    """A word wider than the page, cut into pieces that fit."""
    start, wide = 0, 0.0
    for i, char in enumerate(word):
        step = fonts.width(char)
        if wide + step > limit and i > start:
            yield word[start:i]
            start, wide = i, 0.0
        wide += step
    yield word[start:]


def _wrap(text: str, fonts: Fonts, limit: int):
    space = fonts.width(" ")
    for paragraph in text.replace("\t", "    ").splitlines() or [""]:
        # Leading spaces are kept on the first line, so nesting in a laid-out export still shows.
        body = paragraph.lstrip(" ")
        line = paragraph[: len(paragraph) - len(body)]
        wide, empty = len(line) * space, True
        for word in body.split(" "):
            step = fonts.width(word)
            if wide + (0 if empty else space) + step <= limit:
                line, wide, empty = line + ("" if empty else " ") + word, wide + (0 if empty else space) + step, False
                continue
            if not empty:
                yield line
            *whole, line = _pieces(word, fonts, limit)
            yield from whole
            wide, empty = sum(fonts.width(char) for char in line), False
        yield line


@dataclass
class TextPages:
    lines: list
    dpi: int

    def __post_init__(self):
        self.size = round(FONT_PT * self.dpi / 72)
        self.step = round(self.size * 1.6)
        self.margin = round(MARGIN_IN * self.dpi)
        self.paper = round(PAGE_WIDTH_IN * self.dpi), round(PAGE_HEIGHT_IN * self.dpi)
        self.per_page = (self.paper[1] - 2 * self.margin) // self.step
        self.pages = max(1, -(-len(self.lines) // self.per_page))

    def draw(self, page: int) -> Image.Image:
        index, fonts = min(max(1, page), self.pages) - 1, Fonts(self.size)
        image = Image.new("RGB", self.paper, "white")
        draw = ImageDraw.Draw(image)
        for row, line in enumerate(self.lines[index * self.per_page:(index + 1) * self.per_page]):
            x = self.margin
            for run, font in _runs(line):
                draw.text((x, self.margin + row * self.step), run, font=fonts[font], fill="black")
                x += fonts[font].getlength(run)
        return image


_kept: OrderedDict = OrderedDict()
_lock = threading.Lock()


def lines_of(data: bytes, is_json: bool, dpi: int) -> TextPages:
    """The pages of a text. An officer turns page after page of the same file, so the last few stay cut into lines."""
    key = hashlib.sha256(data).hexdigest(), is_json, dpi
    with _lock:
        if key in _kept:
            _kept.move_to_end(key)
            return _kept[key]
    size, width, margin = round(FONT_PT * dpi / 72), round(PAGE_WIDTH_IN * dpi), round(MARGIN_IN * dpi)
    text = _decode(readable_json(data) if is_json else data)
    pages = TextPages(list(_wrap(text, Fonts(size), width - 2 * margin)), dpi)
    with _lock:
        _kept[key] = pages
        while len(_kept) > KEPT_FILES or (len(_kept) > 1 and sum(len(one.lines) for one in _kept.values()) > KEPT_LINES):
            _kept.popitem(last=False)
    return pages
