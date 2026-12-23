"""
Reads text from pictures of pages with Tesseract, in English, Hindi, Gujarati and Marathi.
"""
import math
import os

import pytesseract
from fastapi import HTTPException
from PIL import Image, ImageOps

# English stays first. With Hindi first, ASCII digits are read wrongly and most table cells
# of account and telephone numbers are lost.
OCR_LANGUAGES = os.environ.get("OCR_LANGUAGES", "eng+hin+guj+mar")

OCR_DPI = 200
# A page whose longer side has fewer pixels than this was scanned, or sent on by a phone, at about half of OCR_DPI. The
# reader then loses much of the small print. Twice as large, it finds a third more of it (docs/implementation/M35.md).
SMALL_PICTURE = 1400
# Pixels. Letters of a page photographed with more are larger than the reader needs, and it would take minutes.
LARGE_PICTURE = 26_000_000
# Pages read from their picture at the same time. Each takes one processor core.
OCR_WORKERS = max(1, min(4, os.cpu_count() or 1))

_checked = set()


def require_languages() -> None:
    """Refuses to read when a language is missing: the page would come out as nonsense."""
    if OCR_LANGUAGES in _checked:
        return
    try:
        installed = set(pytesseract.get_languages(config=""))
    except pytesseract.TesseractNotFoundError:
        raise HTTPException(503, "OCR is not configured: Tesseract is not installed")
    missing = sorted(set(OCR_LANGUAGES.split("+")) - installed)
    if missing:
        raise HTTPException(503, f"OCR is not configured: no language data for {', '.join(missing)}")
    _checked.add(OCR_LANGUAGES)


def upright_on_white(image: Image.Image) -> Image.Image:
    image = ImageOps.exif_transpose(image)
    if image.mode in ("RGBA", "LA") or "transparency" in image.info:
        layer = image.convert("RGBA")
        image = Image.alpha_composite(Image.new("RGBA", layer.size, "white"), layer)
    return image.convert("RGB")


def _read(image: Image.Image, timeout: float, languages: str = None, config: str = "") -> dict:
    require_languages()
    try:
        return pytesseract.image_to_data(
            upright_on_white(image),
            lang=languages or OCR_LANGUAGES,
            config=config,
            output_type=pytesseract.Output.DICT,
            timeout=timeout,
        )
    except RuntimeError as error:
        if "timeout" in str(error).lower():
            raise HTTPException(504, "Reading the page took too long")
        raise


# Tesseract's mode for one block of text, for a piece cut out of a page.
ONE_BLOCK = "--psm 6"


def _words(data: dict):
    words, scores = [], []
    for i, word in enumerate(data["text"]):
        word, score = str(word).strip(), float(data["conf"][i])
        if not word or score < 0:
            continue
        x0, top = data["left"][i], data["top"][i]
        words.append({"text": word, "x0": x0, "top": top, "x1": x0 + data["width"][i], "bottom": top + data["height"][i],
                      "confidence": score / 100})
        scores.append(score / 100)
    return words, (sum(scores) / len(scores) if scores else None)


def read_words(image: Image.Image, timeout: float, languages: str = None, config: str = ""):
    """(words, confidence). Each word has its text, its box in pixels (x0, top, x1, bottom) and its own confidence."""
    return _words(_read(image, timeout, languages, config))


def on_page(words: list, x: float = 0, y: float = 0) -> list:
    """Boxes in points on the page, from boxes in pixels of a picture whose corner is at x, y."""
    scale = 72 / OCR_DPI
    return [
        {**w, "x0": x + w["x0"] * scale, "x1": x + w["x1"] * scale, "top": y + w["top"] * scale, "bottom": y + w["bottom"] * scale}
        for w in words
    ]


def read_page(image: Image.Image, timeout: float):
    """(text, confidence, words). How sure the reader was, 0 to 1, or None when it found nothing; the words
    as read_words gives them."""
    data = _read(image, timeout)
    return (*_text(data), _words(data)[0])


def read_picture(image: Image.Image, timeout: float):
    """As read_page, for a picture somebody sent. A small one is enlarged for the reader and a very large one reduced; the
    boxes stay those of the picture."""
    times = 2 if max(image.size) < SMALL_PICTURE else min(1, math.sqrt(LARGE_PICTURE / (image.width * image.height)))
    if times == 1:
        return read_page(image, timeout)
    size = (max(1, round(times * image.width)), max(1, round(times * image.height)))
    text, confidence, words = read_page(image.resize(size, Image.Resampling.LANCZOS), timeout)
    return text, confidence, [{**w, **{side: w[side] / times for side in ("x0", "top", "x1", "bottom")}} for w in words]


def _text(data: dict):
    lines, scores = {}, []
    for i, word in enumerate(data["text"]):
        word, score = str(word).strip(), float(data["conf"][i])
        if not word or score < 0:
            continue
        line = (data["block_num"][i], data["par_num"][i], data["line_num"][i])
        lines.setdefault(line, []).append(word)
        scores.append(score / 100)

    text = "\n".join(" ".join(words) for words in lines.values())
    return text, (sum(scores) / len(scores) if scores else None)
