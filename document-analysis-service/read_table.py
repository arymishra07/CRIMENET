"""
Reads every sheet of one table file and hands it on as rows of text. Started by office.py:
    python read_table.py <path>
Prints {"error": code}, or first {"kind", "sheets": [{"name", "hidden", "rows": how many}]} and then one line for each
row: [number of the sheet, number of the row, [cells]].
The kind is decided by what the file holds, not by its name: a bank's "xls" is often a web page.
"""
import io
import json
import math
import resource
import sys
import zipfile
from datetime import datetime, timedelta
from decimal import Decimal

import limits


class Refused(Exception):
    """The one word office.py turns into a sentence."""


class Sheets:
    """The rows taken so far, with the limits of one file."""

    def __init__(self):
        self.sheets, self.rows, self.cells = [], 0, 0

    def begin(self, name: str, hidden: bool = False) -> None:
        if len(self.sheets) >= limits.MAX_TABLE_SHEETS:
            raise Refused("TOO_LARGE")
        self.sheets.append({"name": name or f"Sheet {len(self.sheets) + 1}", "hidden": hidden, "rows": []})

    def add(self, number: int, cells: list) -> None:
        while cells and not cells[-1].strip():
            cells.pop()
        if not cells:
            return
        self.rows += 1
        self.cells += len(cells)
        if self.rows > limits.MAX_TABLE_ROWS or len(cells) > limits.MAX_TABLE_COLUMNS or self.cells > limits.MAX_TABLE_CELLS:
            raise Refused("TOO_LARGE")
        self.sheets[-1]["rows"].append([number, cells])


def number_text(value: float) -> str:
    """The number as the sheet holds it: Excel keeps 15 digits, so nothing beyond them is written down."""
    if not math.isfinite(value):
        return ""
    text = format(Decimal(f"{value:.15g}"), "f")
    text = text.rstrip("0").rstrip(".") if "." in text else text
    return "0" if text == "-0" else text


def moment_text(moment: datetime) -> str:
    return f"{moment:%Y-%m-%d}" if (moment.hour, moment.minute, moment.second) == (0, 0, 0) else f"{moment:%Y-%m-%d %H:%M:%S}"


def serial_text(value: float, since_1904: bool = False) -> str:
    """A day number of a sheet as date, as time or as both."""
    seconds = round(value * 86400)
    if 0 <= value < 1:
        seconds = min(seconds, 86399)
        return f"{seconds // 3600:02}:{seconds // 60 % 60:02}:{seconds % 60:02}"
    try:
        # Day 60 of the 1900 system is a 29 February that never was; before it the count is one off.
        start = datetime(1904, 1, 1) if since_1904 else datetime(1899, 12, 30 if value >= 60 else 31)
        return moment_text(start + timedelta(seconds=seconds))
    except (OverflowError, ValueError):
        return number_text(value)


def xls_rows(contents: bytes, sheets: Sheets) -> None:
    import xlrd

    try:
        book = xlrd.open_workbook(file_contents=contents, logfile=io.StringIO(), on_demand=True, ragged_rows=True, formatting_info=False)
    except xlrd.XLRDError as error:
        raise Refused("LOCKED" if "encrypted" in str(error).lower() else "DAMAGED")
    for at in range(book.nsheets):
        sheet = book.sheet_by_index(at)
        sheets.begin(sheet.name, sheet.visibility != 0)
        for number in range(sheet.nrows):
            cells = []
            for kind, value in zip(sheet.row_types(number), sheet.row_values(number)):
                if kind == xlrd.XL_CELL_NUMBER:
                    cells.append(number_text(value))
                elif kind == xlrd.XL_CELL_DATE:
                    cells.append(serial_text(value, book.datemode == 1))
                elif kind == xlrd.XL_CELL_BOOLEAN:
                    cells.append("TRUE" if value else "FALSE")
                elif kind == xlrd.XL_CELL_ERROR:
                    cells.append(xlrd.error_text_from_code.get(value, "#ERROR"))
                else:
                    cells.append(str(value))
            sheets.add(number + 1, cells)
        book.unload_sheet(at)


def names_in_ole(contents: bytes) -> set:
    import olefile

    with olefile.OleFileIO(io.BytesIO(contents)) as ole:
        return {"/".join(path).lower() for path in ole.listdir()}


def decoded(contents: bytes) -> str:
    for mark, encoding in ((b"\xef\xbb\xbf", "utf-8-sig"), (b"\xff\xfe", "utf-16"), (b"\xfe\xff", "utf-16")):
        if contents.startswith(mark):
            return contents.decode(encoding, "replace")
    # UTF-16 without its mark: every second byte of plain letters is a zero.
    head = contents[:2000]
    if head and head[1::2].count(0) > len(head) // 4:
        return contents.decode("utf-16-le", "replace")
    if head and head[0::2].count(0) > len(head) // 4:
        return contents.decode("utf-16-be", "replace")
    try:
        return contents.decode("utf-8")
    except UnicodeDecodeError:
        return contents.decode("cp1252", "replace")


def markup_rows(contents: bytes, sheets: Sheets) -> str:
    from table_markup import mail_page, page_rows, workbook_rows

    text = mail_page(contents) or decoded(contents)
    start = text[:4000].lower()
    if "urn:schemas-microsoft-com:office:spreadsheet" in start:
        workbook_rows(text, sheets)
        return "xml"
    if "<table" in text.lower():
        page_rows(text, sheets)
        return "html"
    if "<html" in start or "<!doctype html" in start:
        raise Refused("NO_TABLE")
    # Plain text under the name of a sheet: the caller reads text itself.
    raise Refused("TEXT")


def read(contents: bytes) -> tuple:
    sheets = Sheets()
    if contents.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        names = names_in_ole(contents)
        if "encryptedpackage" in names:
            raise Refused("LOCKED")
        if "workbook" not in names and "book" not in names:
            raise Refused("WORD" if "worddocument" in names else "NO_TABLE")
        xls_rows(contents, sheets)
        kind = "xls"
    elif contents[:1] == b"\x09" and contents[1:2] in (b"\x00", b"\x02", b"\x04", b"\x08"):
        xls_rows(contents, sheets)
        kind = "xls"
    elif contents.startswith(b"PK"):
        from table_zip import open_rows

        with zipfile.ZipFile(io.BytesIO(contents)) as package:
            names = set(package.namelist())
            if "content.xml" in names:
                kind = "ods"
                open_rows(package, sheets)
            elif "xl/workbook.bin" in names:
                raise Refused("XLSB")
            elif any(name.lower().startswith("word/") for name in names):
                raise Refused("WORD")
            else:
                raise Refused("NO_TABLE")
    else:
        kind = markup_rows(contents, sheets)
    return {"kind": kind, "sheets": [{**sheet, "rows": len(sheet["rows"])} for sheet in sheets.sheets]}, sheets.sheets


def main(path: str) -> None:
    resource.setrlimit(resource.RLIMIT_AS, (limits.OFFICE_MEMORY_BYTES, limits.OFFICE_MEMORY_BYTES))
    with open(path, "rb") as source:
        contents = source.read()
    sheets = []
    try:
        answer, sheets = read(contents)
    except Refused as refusal:
        answer = {"error": str(refusal)}
    except MemoryError:
        answer = {"error": "TOO_LARGE"}
    except Exception as error:
        # The message can quote the document, so only the kind of failure is handed on.
        answer = {"error": "DAMAGED", "kind": type(error).__name__}
    print(json.dumps(answer))
    for at, sheet in enumerate(sheets):
        for number, cells in sheet["rows"]:
            print(json.dumps([at, number, cells]))


if __name__ == "__main__":
    # The two readers below import from this file; under its own name they would get a second copy of Refused.
    sys.modules["read_table"] = sys.modules["__main__"]
    main(sys.argv[1])
