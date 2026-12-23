"""Tables of older and open Office files as rows of text. Every row is invented."""
import json

import pytest

import limits
from office_fixtures import BANK_ROWS, biff, ods, packed, xls


@pytest.fixture
def ask(client, headers):
    def send(contents: bytes, status=200):
        response = client.post("/table-rows", headers=headers, files={"file": ("table", contents, "application/octet-stream")})
        assert response.status_code == status, response.text[:300]
        if status != 200:
            return response.json()
        head, *lines = map(json.loads, response.text.splitlines())
        rows = [[line[1:] for line in lines if line[0] == at] for at in range(len(head["sheets"]))]
        assert [sheet["rows"] for sheet in head["sheets"]] == list(map(len, rows))
        return {**head, "sheets": [{**sheet, "rows": rows[at]} for at, sheet in enumerate(head["sheets"])]}

    return send


def first(answer) -> dict:
    return {number: cells for number, cells in answer["sheets"][0]["rows"]}


@pytest.mark.parametrize("wrap", [xls, biff])
def test_an_old_excel_file_is_read_with_the_numbers_of_its_rows(ask, wrap):
    answer = ask(wrap([("Statement", False, BANK_ROWS), ("Secret", True, [["x"]])]))
    assert answer["kind"] == "xls" and [(s["name"], s["hidden"]) for s in answer["sheets"]] == [("Statement", False), ("Secret", True)]
    rows = first(answer)
    assert 3 not in rows  # the empty one is left out, and the others keep their number
    assert rows[4] == ["Txn Date", "Value Date", "Narration", "Withdrawal", "Deposit", "Balance"]
    assert rows[5] == ["2024-04-01", "2024-04-02", "UPI TEST SHOP", "500.5", "", "99499.5"]
    assert rows[6] == ["2024-04-02 12:00:00", "2024-04-02", "SALARY", "", "25000", "124499.5"]


def test_a_number_is_written_as_the_sheet_holds_it(ask):
    rows = first(ask(xls([("S", False, [[919876500011.0, 0.1, 1.2e22, 123456789012345680.0, -5.50, 1e-7]])])))
    assert rows[1] == ["919876500011", "0.1", "12000000000000000000000", "123456789012346000", "-5.5", "0.0000001"]


def test_a_locked_and_a_damaged_table_have_their_own_sentence(ask):
    assert "password" in ask(xls([("S", False, [["a"]])], locked=True), 422)["detail"]
    assert "damaged" in ask(xls([("S", False, BANK_ROWS)])[:3000], 422)["detail"]
    assert "damaged" in ask(b"PK\x03\x04 nothing behind it", 422)["detail"]
    assert "no table" in ask(b"<html><body>The session has ended</body></html>", 422)["detail"]
    assert "text document" in ask(packed({"word/document.xml": "<w/>"}), 422)["detail"]
    assert ".xlsb" in ask(packed({"xl/workbook.bin": "x"}), 422)["detail"]
    assert "plain text" in ask(b"Date,Amount\n01/04/2024,5\n", 422)["detail"]


def test_a_web_page_named_as_a_table_gives_its_rows_in_order(ask):
    page = """<html><head><style>td {color: red}</style><title>x</title></head><body><p>Account 501000012345678</p>
      <table><tr><td colspan=3>Statement&nbsp;of account</td></tr>
      <tr><th>Date<th>Particulars<th>Amount</tr>
      <tr><td rowspan=2>01/04/2024<td>UPI<br>TEST SHOP<td>500</tr><tr><td>ATM &amp; FEE<td>20</tr></table><div>End</div></body></html>"""
    assert list(first(ask(page.encode())).values()) == [
        ["Account 501000012345678"], ["Statement of account"], ["Date", "Particulars", "Amount"],
        ["01/04/2024", "UPI TEST SHOP", "500"], ["", "ATM & FEE", "20"], ["End"]]


def test_a_page_saved_as_one_file_and_utf16(ask):
    mail = b"MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=\"b\"\r\n\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\n" \
           b"Content-Transfer-Encoding: quoted-printable\r\n\r\n<table><tr><td>=E0=A4=B0=E0=A4=AE<td>5</table>\r\n--b--\r\n"
    assert first(ask(mail))[1] == ["\u0930\u092e", "5"]
    assert first(ask("<table><tr><td>\u20b9 5</td></tr></table>".encode("utf-16")))[1] == ["\u20b9 5"]


def test_excel_xml_of_2003(ask):
    space = 'xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"'
    book = f"""<?xml version="1.0" encoding="utf-8"?><Workbook {space}><Worksheet ss:Name="April"><Table>
      <Row ss:Index="3"><Cell><Data ss:Type="String">Date</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">Amount</Data></Cell></Row>
      <Row><Cell><Data ss:Type="DateTime">2024-04-01T00:00:00.000</Data></Cell><Cell ss:Index="3"><Data ss:Type="Number">500.50</Data></Cell></Row>
      </Table><x:WorksheetOptions xmlns:x="urn:schemas-microsoft-com:office:excel"><x:Visible>SheetHidden</x:Visible></x:WorksheetOptions></Worksheet></Workbook>"""
    answer = ask(book.encode())
    assert answer["sheets"] == [{"name": "April", "hidden": True, "rows": [[3, ["Date", "", "Amount"]], [4, ["2024-04-01", "", "500.5"]]]}]


def test_an_open_document_sheet(ask):
    cell = lambda text, more="": f'<table:table-cell {more}><text:p>{text}</text:p></table:table-cell>'
    rows = ("<table:table-row table:number-rows-repeated='2'><table:table-cell table:number-columns-repeated='1024'/></table:table-row>"
            f"<table:table-row>{cell('Date')}{cell('Amount')}<table:table-cell table:number-columns-repeated='1022'/></table:table-row><table:table-row>"
            + cell("1 Apr", "office:value-type='date' office:date-value='2024-04-01T10:20:30'")
            + cell("shown as 1,234", "office:value-type='float' office:value='1234.5'") + "</table:table-row>"
            "<table:table-row table:number-rows-repeated='1048570'><table:table-cell table:number-columns-repeated='1024'/></table:table-row>")
    assert first(ask(ods(rows))) == {3: ["Date", "Amount"], 4: ["2024-04-01 10:20:30", "1234.5"]}


def test_a_hostile_file_costs_a_sentence_and_no_memory(ask, monkeypatch):
    bomb = b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">&b;</Workbook>'
    assert "damaged" in ask(bomb, 422)["detail"]
    wide = ods("<table:table-row><table:table-cell table:number-columns-repeated='100000'><text:p>x</text:p></table:table-cell></table:table-row>")
    assert "more rows" in ask(wide, 413)["detail"]
    deep = ods("<table:table-row table:number-rows-repeated='1048576'><table:table-cell><text:p>x</text:p></table:table-cell></table:table-row>")
    assert "more rows" in ask(deep, 413)["detail"]


def test_the_key_is_asked_for_and_nothing_of_the_file_is_logged(client, caplog):
    assert client.post("/table-rows", files={"file": ("a", b"x", "text/plain")}).status_code == 401
    assert client.post("/office-text", files={"file": ("a", b"x", "text/plain")}).status_code == 401
    assert client.post("/unlock-pdf", data={"password": "p"}, files={"file": ("a", b"x", "application/pdf")}).status_code == 401
    assert limits.MAX_TABLE_ROWS >= 100_000 and "Workbook" not in json.dumps([record.getMessage() for record in caplog.records])
