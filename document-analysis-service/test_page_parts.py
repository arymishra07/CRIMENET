"""A long PDF read in parts: the same as read whole, and one bad page costs that page only. All contents invented."""
import hashlib
import json
import os
import subprocess
import sys
import textwrap
import time

import pytest

import limits
import page_parts
from made_pdf import made_pdf

HEADERS = {"x-internal-service-key": "test-key"}
MEMO = ["The van stopped near the canal office at nine in the evening", "Paid 12,500.00 on 14/03/2026 by account 50100234567", "The driver left towards the highway with two men"]


def printed(*lines) -> list:
    return [(60, 100 + 24 * at, line) for at, line in enumerate(lines)]


def table(first: int, rows: int) -> list:
    return [(60 + 130 * col, 90 + 20 * at, cell) for at in range(rows)
            for col, cell in enumerate((f"{first + at:02d}/04/2026", f"UPI payment {first + at}", f"{(first + at) * 731}.50"))]


def mixed_pdf() -> bytes:
    """Text, a table and a sentence that run over the edge between pages 3 and 4, scans, a scan under a header, a blank page."""
    return made_pdf(
        {"printed": printed("Statement of account, page one", *MEMO)},
        {"picture": printed(*MEMO)},
        {"printed": [*printed("Date   Payment   Amount"), *table(1, 25), (60, 780, "The total of this account is carried over to the")]},
        {"printed": [(60, 60, "next page and comes to 1,86,450.00 rupees"), *table(26, 12)]},
        {},
        {"picture": printed("A receipt for cement and sand", *MEMO), "printed": [(60, 40, "Copy")]},
        {"picture": [*printed("Typed below a printed heading of the office"), *[(60, 300 + 24 * at, line) for at, line in enumerate(MEMO)]],
         "printed": printed("Typed below a printed heading of the office, seal and signature")},
        {"printed": printed("Last page", *MEMO)},
    )


def ask(client, contents: bytes, **part):
    return client.post("/analyze", files={"file": ("a.pdf", contents, "application/pdf")}, data=part, headers=HEADERS)


def read_in_parts(client, contents: bytes, size: int) -> dict:
    pages, total = [], None
    while total is None or len(pages) < total:
        answer = ask(client, contents, first_page=len(pages) + 1, last_page=len(pages) + size)
        assert answer.status_code == 200, answer.text
        part = answer.json()
        assert part["sha256"] == hashlib.sha256(contents).hexdigest()
        assert part["pages"][0]["pageNumber"] == len(pages) + 1
        pages, total = pages + part["pages"], part["totalPages"]
    return {"pages": pages, "totalPages": total}


@pytest.mark.parametrize("size", [1, 3, 25])
def test_a_file_read_in_parts_says_the_same_as_read_whole(client, size):
    contents = mixed_pdf()
    whole = ask(client, contents)
    assert whole.status_code == 200
    assert read_in_parts(client, contents, size) == whole.json()


def test_the_pages_of_the_whole_are_what_was_put_in(client):
    pages = read_in_parts(client, mixed_pdf(), 3)["pages"]
    assert [page["notCompared"] for page in pages] == [None, "no_text", None, None, "no_text", None, None, None]
    assert "carried over to the" in pages[2]["text"] and "1,86,450.00" in pages[3]["text"]


@pytest.fixture
def reader(tmp_path, monkeypatch):
    """The real reader with one page spoilt: `spoil(3, "...")` runs that line when page 3 is begun."""
    def spoil(number: int, what: str) -> None:
        script = tmp_path / "read_part.py"
        script.write_text(textwrap.dedent(f"""
            import json, os, sys, time
            sys.path.insert(0, {page_parts.HERE!r})
            import read_part
            real = read_part.start_page
            def start_page(page, number, *rest):
                if number == {number}:
                    {what}
                return real(page, number, *rest)
            read_part.start_page = start_page
            read_part.main(sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), float(sys.argv[4]))
        """))
        monkeypatch.setattr(page_parts, "READER", str(script))
    return spoil


@pytest.mark.parametrize("what", ["raise ValueError('a broken page')", "raise MemoryError()", "os._exit(1)", "os.abort()", "time.sleep(600)", "bytearray(8 * 1024 ** 3)"])
def test_a_bad_page_costs_that_page_only(client, reader, monkeypatch, what):
    monkeypatch.setattr(limits, "PAGE_SECONDS", 6)
    reader(3, what)
    contents = mixed_pdf()
    whole = ask(client, contents).json()["pages"]
    answer = ask(client, contents, first_page=1, last_page=8)
    assert answer.status_code == 200, answer.text
    pages = answer.json()["pages"]
    assert [page["pageNumber"] for page in pages] == list(range(1, 9))
    assert pages[2]["notCompared"] == "not_read" and pages[2]["text"] == ""
    assert [page for page in pages if page["pageNumber"] != 3] == [page for page in whole if page["pageNumber"] != 3]


def test_what_did_not_fit_into_the_time_is_left_for_the_next_part(client, monkeypatch):
    monkeypatch.setattr(limits, "PART_SECONDS", 0)
    contents = mixed_pdf()
    first = ask(client, contents, first_page=1, last_page=8).json()
    assert [page["pageNumber"] for page in first["pages"]] == [1] and first["totalPages"] == 8
    assert first["pages"][0]["notCompared"] is None


@pytest.mark.parametrize("contents, status", [(b"%PDF-1.4 cut off", 422), (b"no pdf at all", 422)])
def test_a_damaged_file_is_refused_as_before(client, contents, status):
    whole, part = ask(client, contents), ask(client, contents, first_page=1, last_page=5)
    assert (whole.status_code, part.status_code) == (status, status)
    assert part.json() == whole.json()


def locked_with(password: str, tmp_path) -> bytes:
    plain, locked = tmp_path / "plain.pdf", tmp_path / "locked.pdf"
    plain.write_bytes(made_pdf({"printed": printed("Account 501000012345678", *MEMO)}))
    subprocess.run(["qpdf", "--encrypt", password, password + "-owner", "256", "--", str(plain), str(locked)], check=True)
    return locked.read_bytes()


def test_a_locked_file_says_so_and_can_be_unlocked(client, tmp_path, caplog):
    secret = "pass word \u0930-9"
    contents = locked_with(secret, tmp_path)
    for answer in (ask(client, contents), ask(client, contents, first_page=1, last_page=5)):
        assert (answer.status_code, answer.json()["detail"]) == (423, "The PDF is locked with a password")

    def unlock(password):
        return client.post("/unlock-pdf", files={"file": ("a.pdf", contents, "application/pdf")}, data={"password": password}, headers=HEADERS)

    opened = unlock(secret)
    assert opened.status_code == 200 and "501000012345678" in ask(client, opened.content, first_page=1, last_page=1).json()["pages"][0]["text"]
    wrong = unlock("something else")
    assert wrong.status_code == 422 and "password is wrong" in wrong.json()["detail"]
    assert "something else" not in wrong.text + caplog.text and secret not in caplog.text


def test_of_a_very_long_file_the_first_pages_are_read(client):
    contents = made_pdf(*[{"printed": [(60, 100, f"Page {number} of a very long file, with enough letters on it to count as text")]} for number in range(1, 504)])
    end = ask(client, contents, first_page=499, last_page=510).json()
    assert [page["pageNumber"] for page in end["pages"]] == [499, 500]
    assert (end["totalPages"], end["pagesInFile"]) == (500, 503)
    beyond = ask(client, contents, first_page=501, last_page=503)
    assert beyond.status_code == 400 and "501" in beyond.json()["detail"]


def test_the_limits_of_a_part(client, monkeypatch):
    contents = made_pdf({"printed": printed("One page")})
    assert ask(client, contents, first_page=2, last_page=3).status_code == 400
    assert ask(client, contents, first_page=0, last_page=3).status_code == 400
    assert ask(client, contents, first_page=1, last_page=limits.PART_PAGES + 1).status_code == 400
    monkeypatch.setattr(limits, "PART_WAIT_SECONDS", 0.2)
    for _ in range(limits.PARTS_AT_ONCE):
        page_parts._places.acquire()
    try:
        assert ask(client, contents, first_page=1, last_page=1).status_code == 503
    finally:
        for _ in range(limits.PARTS_AT_ONCE):
            page_parts._places.release()
    assert ask(client, contents, first_page=1, last_page=1).status_code == 200


def test_a_missing_reader_of_pictures_is_not_taken_for_a_bad_page(client, monkeypatch):
    monkeypatch.setenv("OCR_LANGUAGES", "eng+xyz")
    contents = mixed_pdf()
    assert ask(client, contents, first_page=2, last_page=2).status_code == 503
    page = ask(client, contents, first_page=1, last_page=1).json()["pages"][0]
    assert (page["notCompared"], page["text"][:9]) == ("no_reader", "Statement")


def test_the_reader_gets_none_of_the_keys(monkeypatch, tmp_path):
    seen = {}
    monkeypatch.setattr(subprocess, "Popen", lambda *args, **kw: seen.update(kw["env"]) or (_ for _ in ()).throw(RuntimeError("seen")))
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "x")
    with pytest.raises(RuntimeError):
        page_parts.read_part(b"x", None, 1, 1)
    assert "INTERNAL_SERVICE_KEY" not in seen and "AWS_SECRET_ACCESS_KEY" not in seen and "PATH" in seen
