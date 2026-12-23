"""
A picture as an officer should see it: the right way up, on white, not larger than a screen needs, and page by page
when a scanner put several into one file.
"""
import math

from PIL import Image, ImageOps

# Enough to read a photographed page, and drawn, marked and sent in about a second.
SHOWN_PIXELS = 5_000_000
# Smaller pictures are enlarged up to this, so that the officer's name across them can be read.
SHOWN_AT_LEAST = 1_600


def page_count(image: Image.Image) -> int:
    """Only TIFF holds pages. The other pictures of a GIF or of a phone photograph are movements or smaller copies."""
    return getattr(image, "n_frames", 1) if image.format == "TIFF" else 1


def on_white(image: Image.Image) -> Image.Image:
    """In plain colours, the right way up. Scanners also write grey in 16 bits, which has to be brought down first."""
    image = ImageOps.exif_transpose(image)
    if image.mode.startswith("I"):
        brightest = image.getextrema()[1]
        part = 255 / brightest if brightest > 255 else 1
        image = image.point(lambda value: value * part + 0).convert("L")
    if image.mode in ("RGBA", "LA", "PA") or "transparency" in image.info:
        layer = image.convert("RGBA")
        image = Image.alpha_composite(Image.new("RGBA", layer.size, "white"), layer)
    return image.convert("RGB")


def shown(image: Image.Image, detail: float = 1.0) -> Image.Image:
    """The picture at the size it is shown in. `detail` below 1 keeps less of it."""
    width, height = image.size
    # A long picture of a chat stays as wide as it is, or nobody could read it.
    most = SHOWN_PIXELS * (4 if max(width, height) > 3 * min(width, height) else 1)
    scale = min(max(1.0, SHOWN_AT_LEAST / max(width, height)), 1.56, math.sqrt(most / (width * height))) * detail
    # A JPEG can be unpacked at a half, a quarter or an eighth, which saves most of the time and memory of a large photograph.
    image.draft("RGB", (max(1, int(width * scale)), max(1, int(height * scale))))
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    turned = image.getexif().get(0x0112, 1) in (5, 6, 7, 8)
    return on_white(image).resize(size[::-1] if turned else size, Image.Resampling.LANCZOS)
