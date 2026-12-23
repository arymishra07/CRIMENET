"""
How much one request may ask for. A small upload can declare a huge page or picture, so sizes
are read from headers and checked before anything is decoded or drawn.
"""
import io

from fastapi import HTTPException, UploadFile
from PIL import Image

MAX_UPLOAD_BYTES = 100 * 1024 * 1024
MAX_PDF_PAGES = 500
# A 50-megapixel phone photograph and an A1 drawing at 200 DPI both fit.
MAX_IMAGE_DIM = 12_000
MAX_IMAGE_PIXELS = 60_000_000
# A long picture of a chat has few pixels but one very long side. The text reader takes no longer one than this.
MAX_PICTURE_SIDE = 32_000
# Newer phones write JPEG of 108 and 200 megapixels. A JPEG can be unpacked at half its size, so these are taken too.
MAX_JPEG_PIXELS = 240_000_000
Image.MAX_IMAGE_PIXELS = MAX_JPEG_PIXELS

QPDF_TIMEOUT_SECONDS = 60
CONVERT_TIMEOUT_SECONDS = 60
OCR_TIMEOUT_SECONDS = 120
ANALYZE_TIMEOUT_SECONDS = 600
SIGNATURE_TIMEOUT_SECONDS = 90
MAX_SIGNATURES = 30
FILE_TIMES_TIMEOUT_SECONDS = 30
# The file's own text is also compared with its picture, page by page, until this many seconds after the start.
# Pages left then are reported as not compared; what the file says is given either way.
COMPARE_UNTIL_SECONDS = 240
COMPARE_PAGE_SECONDS = 60
# A long PDF is read in parts. All together stay under five minutes, after which some clients hang up:
# waiting for a place, starting pages, and then the last page and the reading of its picture.
PART_PAGES = 25
PART_WAIT_SECONDS = 45
PART_SECONDS = 60
PAGE_SECONDS = 60
PARTS_AT_ONCE = 2
PART_MEMORY_BYTES = 3 * 1024 ** 3
# A table is handed on whole, as text. More than this is not one statement or one call list.
TABLE_TIMEOUT_SECONDS = 90
MAX_TABLE_SHEETS = 200
MAX_TABLE_ROWS = 200_000
MAX_TABLE_COLUMNS = 500
MAX_TABLE_CELLS = 4_000_000
OFFICE_TIMEOUT_SECONDS = 60
OFFICE_MEMORY_BYTES = 2 * 1024 ** 3
# What a packed Office file may come to when it is unpacked.
MAX_UNPACKED_BYTES = 400 * 1024 * 1024
# Pictures inside an Office file that are read like an attached picture, and the time for all of them together.
MAX_PICTURES_READ = 40
PICTURES_SECONDS = 150
MAX_PICTURES_BYTES = 200 * 1024 * 1024


def check_bytes(size: int) -> None:
    if size > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"The file is larger than {MAX_UPLOAD_BYTES} bytes")


def read_upload(file: UploadFile) -> bytes:
    contents = file.file.read(MAX_UPLOAD_BYTES + 1)
    check_bytes(len(contents))
    return contents


def check_dimensions(width: float, height: float) -> None:
    if width > MAX_IMAGE_DIM or height > MAX_IMAGE_DIM or width * height > MAX_IMAGE_PIXELS:
        raise HTTPException(413, "The page or picture dimensions are larger than allowed")


def check_picture(width: int, height: int) -> None:
    if max(width, height) > MAX_PICTURE_SIDE or width * height > MAX_IMAGE_PIXELS:
        raise HTTPException(413, f"The picture is {width} by {height} pixels, which is larger than can be read here")


def shrunk_by(image: Image.Image) -> float:
    """How large the opened picture is beside the one in the file: 1, or less for a very large JPEG."""
    return image.width / image.info.get("width in the file", image.width)


def open_image(contents: bytes) -> Image.Image:
    """The picture with its size checked; its pixels are not decoded yet. A very large JPEG is opened at half its size."""
    try:
        image = Image.open(io.BytesIO(contents))
    except Image.DecompressionBombError:
        raise HTTPException(413, "The page or picture dimensions are larger than allowed")
    except Exception:
        raise HTTPException(400, "Could not process image")
    width, height = image.size
    if image.format == "JPEG" and MAX_IMAGE_PIXELS < width * height <= MAX_JPEG_PIXELS:
        image.draft("RGB", (width // 2, height // 2))
        image.info["width in the file"] = width
    check_picture(*image.size)
    return image
