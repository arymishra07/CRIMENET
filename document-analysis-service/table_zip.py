"""Tables in OpenDocument sheets (.ods). Excel files of 2007 and later are read by the server itself."""
import re
import zipfile

from defusedxml.ElementTree import iterparse

import limits
from read_table import Refused, number_text

OFFICE = "{urn:oasis:names:tc:opendocument:xmlns:office:1.0}"
TABLE = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
TEXT = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
STYLE = "{urn:oasis:names:tc:opendocument:xmlns:style:1.0}"


def check_package(package: zipfile.ZipFile) -> None:
    """The size the file declares for its text parts; reading stops there too, so a false one gains nothing."""
    parts = [part for part in package.infolist() if part.filename.lower().endswith((".xml", ".rels"))]
    if any(part.flag_bits & 1 for part in parts):
        raise Refused("LOCKED")
    if sum(part.file_size for part in parts) > limits.MAX_UNPACKED_BYTES:
        raise Refused("TOO_LARGE")


def local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def text_of(element) -> str:
    """The paragraphs of an OpenDocument cell. Notes that people stuck to it are not part of its value."""
    out = []

    def walk(node):
        if node.tag == OFFICE + "annotation":
            return
        if node.tag == TEXT + "s":
            out.append(" " * min(int(node.get(TEXT + "c") or 1), 1000))
        elif node.tag in (TEXT + "tab", TEXT + "line-break"):
            out.append(" ")
        out.append(node.text or "")
        for child in node:
            walk(child)
            if node.tag != OFFICE + "annotation":
                out.append(child.tail or "")
        if node.tag == TEXT + "p":
            out.append(" ")

    walk(element)
    return "".join(out).strip()


def _open_value(cell) -> str:
    kind = cell.get(OFFICE + "value-type")
    if kind == "date":
        moment = re.match(r"(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d:\d\d))?", cell.get(OFFICE + "date-value") or "")
        if moment:
            return moment[1] if moment[2] in (None, "00:00:00") else f"{moment[1]} {moment[2]}"
    elif kind == "time":
        time = re.match(r"PT(\d+)H(\d+)M(\d+)", cell.get(OFFICE + "time-value") or "")
        if time:
            return f"{int(time[1]):02}:{int(time[2]):02}:{int(time[3]):02}"
    elif kind in ("float", "currency", "percentage"):
        try:
            return number_text(float(cell.get(OFFICE + "value")))
        except (TypeError, ValueError):
            pass
    return text_of(cell)


def open_rows(package: zipfile.ZipFile, sheets) -> None:
    check_package(package)
    if "META-INF/manifest.xml" in package.namelist() and b"encryption-data" in package.read("META-INF/manifest.xml"):
        raise Refused("LOCKED")
    if b"opendocument.text" in (package.read("mimetype") if "mimetype" in package.namelist() else b""):
        raise Refused("WORD")
    number, cells, hidden = 0, None, set()
    with package.open("content.xml") as source:
        for event, element in iterparse(source, events=("start", "end")):
            tag = element.tag
            if event == "start":
                if tag == TABLE + "table":
                    sheets.begin(element.get(TABLE + "name", ""), element.get(TABLE + "style-name") in hidden)
                    number = 0
                elif tag == TABLE + "table-row":
                    cells = []
                continue
            if tag == STYLE + "style" and any(local(child.tag) == "table-properties" and child.get(TABLE + "display") == "false" for child in element):
                hidden.add(element.get(STYLE + "name"))
            elif tag in (TABLE + "table-cell", TABLE + "covered-table-cell") and cells is not None:
                value, times = _open_value(element), int(element.get(TABLE + "number-columns-repeated") or 1)
                # A sheet ends in one empty cell that is repeated to the edge.
                if len(cells) + times > limits.MAX_TABLE_COLUMNS:
                    if value:
                        raise Refused("TOO_LARGE")
                    times = max(0, limits.MAX_TABLE_COLUMNS - len(cells))
                cells += [value] * times
            elif tag == TABLE + "table-row" and cells is not None:
                times = int(element.get(TABLE + "number-rows-repeated") or 1)
                if any(cells):
                    for more in range(times):
                        sheets.add(number + more + 1, list(cells))
                number, cells = number + times, None
                element.clear()
