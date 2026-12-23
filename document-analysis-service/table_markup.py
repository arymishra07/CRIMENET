"""Tables in a web page, in a page saved as one file (MHTML) and in Excel's own XML of 2003."""
import email
import email.policy
import io
import re
from html.parser import HTMLParser

from defusedxml.ElementTree import iterparse

import limits
from read_table import Refused, number_text

SKIPPED = {"script", "style", "title", "template", "noscript"}
BREAKS = {"br", "p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6"}


def _span(value) -> int:
    try:
        return max(1, min(int(value or 1), limits.MAX_TABLE_COLUMNS))
    except ValueError:
        return 1


class _Page(HTMLParser):
    """Every row of every table, and the text around the tables as rows of one cell, in the order of the page."""

    def __init__(self, sheets):
        super().__init__(convert_charrefs=True)
        self.sheets, self.number, self.skipping = sheets, 0, 0
        # One entry for each open table: its row so far, the cell being written, and cells that reach down.
        self.tables, self.loose = [], []

    def put(self, cells: list) -> None:
        self.number += 1
        self.sheets.add(self.number, cells)

    def end_loose(self) -> None:
        text = " ".join("".join(self.loose).split())
        self.loose = []
        if text:
            self.put([text])

    def end_cell(self) -> None:
        table = self.tables[-1]
        if table["cell"] is None:
            return
        text, (across, down) = " ".join("".join(table["cell"]).split()), table["span"]
        table["cell"] = None
        self.fill(table)
        at = len(table["row"])
        table["row"] += [text] + [""] * (across - 1)
        if down > 1:
            for column in range(at, at + across):
                table["reach"][column] = down - 1

    def fill(self, table: dict) -> None:
        while table["reach"].get(len(table["row"])):
            table["reach"][len(table["row"])] -= 1
            table["row"].append("")

    def end_row(self) -> None:
        if not self.tables or self.tables[-1]["row"] is None:
            return
        self.end_cell()
        table = self.tables[-1]
        self.fill(table)
        row, table["row"] = table["row"], None
        for column in list(table["reach"]):
            if column >= len(row) and table["reach"][column]:
                table["reach"][column] -= 1
        self.put(row)

    def handle_starttag(self, tag, attributes):
        if tag in SKIPPED:
            self.skipping += 1
        elif tag == "table":
            if not self.tables:
                self.end_loose()
            elif self.tables[-1]["row"] is not None:
                # A table inside a cell: what stood before it is a row of its own.
                self.end_row()
            self.tables.append({"row": None, "cell": None, "span": (1, 1), "reach": {}})
        elif tag == "tr" and self.tables:
            self.end_row()
            self.tables[-1]["row"] = []
        elif tag in ("td", "th") and self.tables:
            if self.tables[-1]["row"] is None:
                self.tables[-1]["row"] = []
            self.end_cell()
            of = dict(attributes)
            self.tables[-1]["cell"], self.tables[-1]["span"] = [], (_span(of.get("colspan")), _span(of.get("rowspan")))
        elif tag in BREAKS:
            if self.tables:
                self.handle_data(" ")
            else:
                self.end_loose()

    def handle_endtag(self, tag):
        if tag in SKIPPED:
            self.skipping = max(0, self.skipping - 1)
        elif tag == "table" and self.tables:
            self.end_row()
            self.tables.pop()
        elif tag == "tr":
            self.end_row()
        elif tag in ("td", "th") and self.tables and self.tables[-1]["row"] is not None:
            self.end_cell()
        elif tag in BREAKS and not self.tables:
            self.end_loose()

    def handle_data(self, data):
        if self.skipping:
            return
        if not self.tables:
            self.loose.append(data)
        elif self.tables[-1]["cell"] is not None:
            self.tables[-1]["cell"].append(data)

    def finish(self) -> None:
        self.close()
        while self.tables:
            self.end_row()
            self.tables.pop()
        self.end_loose()


def page_rows(text: str, sheets) -> None:
    sheets.begin("Page")
    page = _Page(sheets)
    page.feed(text)
    page.finish()


def mail_page(contents: bytes):
    """The largest web page in a page saved as one file, or nothing if this is not one."""
    if not re.match(rb"(?is)\s*(from|mime-version|content-type|subject|date|snapshot-content-location):", contents[:400]):
        return None
    pages = [part.get_content() for part in email.message_from_bytes(contents, policy=email.policy.default).walk()
             if part.get_content_type() == "text/html"]
    return max(pages, key=len, default=None)


def workbook_rows(text: str, sheets) -> None:
    space = "{urn:schemas-microsoft-com:office:spreadsheet}"
    # The declaration may name an encoding the text no longer has.
    source = io.BytesIO(re.sub(r"^\s*<\?xml[^>]*\?>", "", text, count=1).encode("utf-8"))
    number, cells = 0, None
    for event, element in iterparse(source, events=("start", "end")):
        if event == "start":
            if element.tag == space + "Worksheet":
                sheets.begin(element.get(space + "Name", ""))
                number = 0
            elif element.tag == space + "Row":
                number, cells = int(element.get(space + "Index") or number + 1), []
            continue
        if element.tag == space + "Cell" and cells is not None:
            at = int(element.get(space + "Index") or len(cells) + 1)
            if at > limits.MAX_TABLE_COLUMNS:
                raise Refused("TOO_LARGE")
            cells += [""] * (at - 1 - len(cells))
            data = element.find(space + "Data")
            value = "" if data is None else " ".join("".join(data.itertext()).split())
            kind = None if data is None else data.get(space + "Type")
            if kind == "DateTime":
                value = _moment(value)
            elif kind == "Number" and value:
                try:
                    value = number_text(float(value))
                except ValueError:
                    pass
            cells.append(value)
            cells += [""] * min(int(element.get(space + "MergeAcross") or 0), limits.MAX_TABLE_COLUMNS)
        elif element.tag == space + "Row" and cells is not None:
            sheets.add(number, cells)
            cells = None
            element.clear()
        elif element.tag == "{urn:schemas-microsoft-com:office:excel}Visible" and sheets.sheets:
            sheets.sheets[-1]["hidden"] = "hidden" in (element.text or "").lower()


def _moment(value: str) -> str:
    match = re.match(r"(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)", value)
    if not match:
        return value
    if match[1] in ("1899-12-31", "1899-12-30"):
        return match[2]
    return match[1] if match[2] == "00:00:00" else f"{match[1]} {match[2]}"
