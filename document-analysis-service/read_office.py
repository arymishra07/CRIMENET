"""
Takes the text and the pictures out of one Office document. Started by office.py:
    python read_office.py <path> <folder for the pictures>
Prints {"kind", "text", "beside", "cut", "pictures": [file names], "others"} or {"error": code}. `text` is left out for a
newer Word file, which the server reads itself. `others` are pictures of a kind that cannot be read here.
"""
import io
import json
import os
import re
import resource
import sys
import zipfile

from defusedxml.ElementTree import iterparse

import limits
from read_table import Refused, decoded

READABLE = {".png": "png", ".jpg": "jpg", ".jpeg": "jpg", ".jpe": "jpg", ".gif": "gif", ".bmp": "bmp", ".tif": "tif", ".tiff": "tif", ".webp": "webp"}
MAX_TEXT = 20_000_000


class _Lines:
    """Takes the rows of a web page as lines of text."""

    def __init__(self):
        self.lines = []

    def begin(self, _name, _hidden=False):
        pass

    def add(self, _number, cells):
        if any(cells):
            self.lines.append("\t".join(cells).rstrip())


def _in_order(name: str) -> list:
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", name)]


def _packed_pictures(package: zipfile.ZipFile, *folders: str) -> tuple:
    """The pictures that lie in the file, in the order of their numbers. Those too large to take out are counted with the others."""
    taken, others, size = [], 0, 0
    parts = [part for part in package.infolist() if part.filename.startswith(folders) and not part.is_dir() and part.file_size]
    for part in sorted(parts, key=lambda one: _in_order(one.filename)):
        ending = READABLE.get(os.path.splitext(part.filename.lower())[1])
        size += part.file_size
        if ending is None or part.flag_bits & 1 or size > limits.MAX_PICTURES_BYTES:
            others += 1
            continue
        taken.append([ending, package.read(part)])
    return taken, others


def _open_text(package: zipfile.ZipFile) -> tuple:
    from table_zip import OFFICE, STYLE, TABLE, TEXT, check_package, text_of

    check_package(package)
    names = package.namelist()
    if "META-INF/manifest.xml" in names and b"encryption-data" in package.read("META-INF/manifest.xml"):
        raise Refused("LOCKED")
    out, beside, cell, passed, aside = [], [], None, 0, None
    for name in ("content.xml", "styles.xml"):
        if name not in names:
            continue
        with package.open(name) as source:
            for event, element in iterparse(source, events=("start", "end")):
                tag, start = element.tag, event == "start"
                # Struck out text is kept in the file but is not part of the document any more.
                if tag == TEXT + "tracked-changes":
                    passed += 1 if start else -1
                elif tag == OFFICE + "annotation" and start:
                    aside = "Comment"
                elif tag in (STYLE + "header", STYLE + "footer") and start:
                    aside = "Header or footer"
                elif tag == TEXT + "note-body" and start:
                    aside = "Footnote"
                elif tag in (OFFICE + "annotation", STYLE + "header", STYLE + "footer", TEXT + "note-body"):
                    aside = None
                elif start and tag == TABLE + "table-cell":
                    cell = []
                elif not start and tag == TABLE + "table-cell" and cell is not None:
                    out.append(" ".join(cell) + "\t")
                    cell = None
                elif not start and tag == TABLE + "table-row":
                    out.append("\n")
                elif not start and tag in (TEXT + "p", TEXT + "h") and not passed:
                    text = text_of(element)
                    if aside:
                        beside.append((aside, text)) if text else None
                    elif name == "content.xml":
                        cell.append(text) if cell is not None else out.append(text + "\n")
    return "".join(out), beside


def _word_xml(text: str) -> str:
    """The text of a Word file saved as one XML file: the forms of 2003 and of later years name these parts alike."""
    out = []
    source = io.BytesIO(re.sub(r"^\s*<\?xml[^>]*\?>", "", text, count=1).encode("utf-8"))
    for _event, element in iterparse(source):
        tag = element.tag.rsplit("}", 1)[-1]
        if tag == "r":
            for part in element:
                kind = part.tag.rsplit("}", 1)[-1]
                out.append((part.text or "") if kind == "t" else {"tab": "\t", "br": "\n", "cr": "\n"}.get(kind, ""))
        elif tag in ("p", "tr"):
            out.append("\n")
        elif tag == "tc":
            # The last line of a cell ends with the cell.
            out[-1:] = ["\t"]
    return "".join(out)


def read(contents: bytes) -> dict:
    said = {"text": None, "beside": [], "cut": False, "pictures": [], "others": 0}
    if contents.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        from word_doc import read_doc

        said["kind"] = "doc"
        said["text"], said["beside"], said["pictures"], said["others"] = read_doc(contents)
    elif contents.lstrip()[:5].lower() == b"{\\rtf":
        from rtf_text import read_rtf

        said["kind"] = "rtf"
        said["text"], said["beside"], said["pictures"], said["others"], said["cut"] = read_rtf(contents)
    elif contents.startswith(b"PK"):
        with zipfile.ZipFile(io.BytesIO(contents)) as package:
            names = package.namelist()
            if "content.xml" in names:
                said["kind"] = "odt"
                said["text"], said["beside"] = _open_text(package)
                said["pictures"], said["others"] = _packed_pictures(package, "Pictures/", "media/")
            elif "word/document.xml" in names:
                said["kind"] = "docx"
                said["pictures"], said["others"] = _packed_pictures(package, "word/media/")
            else:
                raise Refused("NOT_WORD")
    else:
        from table_markup import mail_page, page_rows

        text = mail_page(contents) or decoded(contents)
        start = text[:4000].lower()
        if "schemas.microsoft.com/office/word/2003/wordml" in start or "schemas.microsoft.com/office/2006/xmlpackage" in start:
            said["kind"], said["text"] = "xml", _word_xml(text)
        elif "<html" in start or "<!doctype html" in start:
            lines = _Lines()
            page_rows(text, lines)
            said["kind"], said["text"] = "html", "\n".join(lines.lines)
        elif "\0" in text or sum(1 for letter in text[:4000] if ord(letter) < 9 or letter == "\ufffd") > 20:
            raise Refused("NOT_WORD")
        else:
            said["kind"], said["text"] = "text", text
    return said


def main(path: str, folder: str) -> None:
    resource.setrlimit(resource.RLIMIT_AS, (limits.OFFICE_MEMORY_BYTES, limits.OFFICE_MEMORY_BYTES))
    with open(path, "rb") as source:
        contents = source.read()
    try:
        answer = read(contents)
        if answer["text"] is not None and len(answer["text"]) > MAX_TEXT:
            raise Refused("TOO_LARGE")
        names = []
        for number, (ending, picture) in enumerate(answer["pictures"], 1):
            names.append(f"{number}.{ending}")
            with open(os.path.join(folder, names[-1]), "wb") as out:
                out.write(picture)
        answer["pictures"] = names
    except Refused as refusal:
        answer = {"error": str(refusal)}
    except MemoryError:
        answer = {"error": "TOO_LARGE"}
    except Exception as error:
        # The message can quote the document, so only the kind of failure is handed on.
        answer = {"error": "DAMAGED", "kind": type(error).__name__}
    json.dump(answer, sys.stdout, ensure_ascii=True)


if __name__ == "__main__":
    # `python file.py` runs a file under another name; the readers import Refused from the one read_table.
    main(sys.argv[1], sys.argv[2])
