"""
What a file says about its own time, read in a process of its own. Usage: read_file_times.py <path> <mime type>.
Prints {"times": [...]} or {"error": kind}. Nothing here is checked: anybody can set these times.
"""
import json
import re
import sys
import zipfile
from datetime import datetime

MEMORY_BYTES = 2 * 1024**3
MAX_PROPERTIES_BYTES = 1024 * 1024
WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
EXCEL = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PICTURES = ("image/jpeg", "image/png", "image/webp", "image/tiff", "image/heic")


def entry(kind, field, written, moment=None, day_only=False, offset=None):
    """`local` is the clock as written. No offset means that the file names no zone; none is assumed."""
    local = moment and moment.strftime("%Y-%m-%d" if day_only else "%Y-%m-%dT%H:%M:%S")
    return {"kind": kind, "field": field, "written": written[:100], "local": local or None, "offset": offset if local else None}


def offset_of(text):
    match = re.fullmatch(r"([+-])(\d{2}):?'?(\d{2})?'?", text or "")
    if not match:
        return "+00:00" if (text or "").strip("'0") in ("Z", "z") else None
    sign, hours, minutes = match[1], int(match[2]), int(match[3] or 0)
    return f"{sign}{hours:02}:{minutes:02}" if hours <= 14 and minutes < 60 else None


def moment_of(digits):
    """14 digits, or 12 without seconds."""
    try:
        return datetime.strptime(digits.ljust(14, "0"), "%Y%m%d%H%M%S")
    except ValueError:
        return None


# A camera with an unset clock writes blanks or zeros, which says nothing.
def is_unset(written):
    return not re.sub(r"[\s:0]", "", written)


def picture_times(path):
    from PIL import Image
    from pillow_heif import register_heif_opener

    import limits

    register_heif_opener()
    with Image.open(path) as image:
        limits.check_dimensions(*image.size)
        exif = image.getexif()
        # While the file is open: details are only read when asked for.
        details = dict(exif.get_ifd(0x8769))
        main = {306: exif.get(306)}
    times = []
    for kind, field, holder, tag, offset_tag in (
        ("TAKEN", "EXIF DateTimeOriginal", details, 36867, 36881),
        ("DIGITISED", "EXIF DateTimeDigitized", details, 36868, 36882),
        ("CHANGED", "EXIF DateTime", main, 306, 36880),
    ):
        written = text_of(holder.get(tag))
        if is_unset(written):
            continue
        match = re.fullmatch(r"(\d{4})[:\-/](\d{2})[:\-/](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?", written)
        offset = text_of(details.get(offset_tag))
        times.append(entry(kind, field, f"{written} {offset}".strip(), match and moment_of("".join(match.groups())), offset=offset_of(offset)))
    return times


def text_of(value):
    if value is None:
        return ""
    if isinstance(value, bytes):
        value = value.decode("utf-8", "replace")
    return str(value).strip(" \0\t\r\n")


def pdf_times(path):
    from pdfminer.pdfdocument import PDFDocument
    from pdfminer.pdfparser import PDFParser
    from pdfminer.pdftypes import resolve1
    from pdfminer.utils import decode_text

    with open(path, "rb") as file:
        found = [resolve1(info) for info in PDFDocument(PDFParser(file)).info]
        times = []
        for kind, name in (("CREATED", "CreationDate"), ("CHANGED", "ModDate")):
            # Newest first: a later save of the file puts its own list in front.
            value = next((resolve1(info[name]) for info in found if isinstance(info, dict) and name in info), None)
            written = decode_text(value).strip(" \0") if isinstance(value, bytes) else text_of(value)
            if written:
                times.append(pdf_entry(kind, f"PDF {name}", written))
    return times


def pdf_entry(kind, field, written):
    match = re.fullmatch(r"(?:D:)?(\d{8})(\d{4}(?:\d{2})?)?\s*(Z.*|[+-].*)?", written)
    if not match:
        return entry(kind, field, written)
    day_only = match[2] is None
    return entry(kind, field, written, moment_of(match[1] + (match[2] or "")), day_only, offset_of(match[3]))


def office_times(path):
    from defusedxml import ElementTree

    with zipfile.ZipFile(path) as package:
        if "docProps/core.xml" not in package.namelist():
            return []
        with package.open("docProps/core.xml") as part:
            content = part.read(MAX_PROPERTIES_BYTES + 1)
    if len(content) > MAX_PROPERTIES_BYTES:
        raise ValueError("the list of properties is too long")
    root, times = ElementTree.fromstring(content), []
    for kind, name in (("CREATED", "created"), ("CHANGED", "modified")):
        written = text_of(root.findtext(f"{{http://purl.org/dc/terms/}}{name}"))
        if not written:
            continue
        match = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?", written)
        digits = "".join(part for part in match.groups()[:6] if part) if match else ""
        times.append(entry(kind, f"document properties, {name}", written, moment_of(digits) if digits else None,
                           day_only=len(digits) == 8, offset=offset_of(match and match[7])))
    return times


def read(path, mime):
    if mime in PICTURES:
        return picture_times(path)
    if mime == "application/pdf":
        return pdf_times(path)
    if mime in (WORD, EXCEL):
        return office_times(path)
    return None


def main(path, mime):
    import resource

    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    try:
        times = read(path, mime)
    except Exception as problem:  # a failed reading is said, never taken for "no time"
        return {"error": "PASSWORD" if "Password" in type(problem).__name__ else "UNREADABLE", "kind": type(problem).__name__}
    return {"error": "NO_READER"} if times is None else {"times": times}


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1], sys.argv[2])))
