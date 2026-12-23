import io
import logging
import os
import shutil
import subprocess
import tempfile

import pytest
from PIL import Image

import analyze_ops
import limits
from conftest import encoded

SECRET = "pa55-w0rd-for-test"
TOO_LONG, TOO_MANY = (limits.MAX_PICTURE_SIDE + 1, 100), (8_000, limits.MAX_IMAGE_PIXELS // 8_000 + 1)


def scan_pdf(pages=1, resolution=72.0) -> bytes:
    sheets = [Image.new("RGB", (200, 200), "white") for _ in range(pages)]
    return encoded(sheets[0], "PDF", save_all=True, append_images=sheets[1:], resolution=resolution)


def analyze(client, headers, data, name="a.pdf", mime="application/pdf", **form):
    return client.post("/analyze", headers=headers, files={"file": (name, data, mime)}, data=form)


def test_the_image_installs_qpdf():
    with open(os.path.join(os.path.dirname(__file__), "Dockerfile")) as dockerfile:
        assert " qpdf " in dockerfile.read()


def test_the_password_is_never_on_the_command_line_or_in_the_reply(client, headers, monkeypatch, caplog):
    calls = []

    def fake_run(command, **kwargs):
        calls.append((command, kwargs))
        if kwargs.get("check"):
            raise subprocess.CalledProcessError(2, command)
        return subprocess.CompletedProcess(command, 2, b"", b"invalid password")

    monkeypatch.setattr(subprocess, "run", fake_run)
    with caplog.at_level(logging.DEBUG):
        response = analyze(client, headers, scan_pdf(), password=SECRET)

    [(command, options)] = calls
    assert not any(SECRET in part for part in command)
    assert options["input"] == f"{SECRET}\n".encode()
    assert options["timeout"] > 0
    assert response.status_code == 422
    assert SECRET not in response.text and SECRET not in caplog.text


@pytest.mark.parametrize("raised, status", [
    (FileNotFoundError(), 503),
    (subprocess.TimeoutExpired("qpdf", 1), 504),
])
def test_qpdf_missing_or_stuck(client, headers, monkeypatch, raised, status):
    def fake_run(command, **kwargs):
        raise raised

    monkeypatch.setattr(subprocess, "run", fake_run)
    response = analyze(client, headers, scan_pdf(), password=SECRET)
    assert response.status_code == status
    assert SECRET not in response.text


@pytest.mark.skipif(not shutil.which("qpdf"), reason="qpdf is not installed")
def test_a_protected_pdf_is_read_with_the_real_qpdf(client, headers, monkeypatch, tmp_path):
    monkeypatch.setattr(analyze_ops, "read_page", lambda image, timeout: ("read", 1.0, []))
    plain, locked = tmp_path / "plain.pdf", tmp_path / "locked.pdf"
    plain.write_bytes(scan_pdf())
    subprocess.run(["qpdf", "--encrypt", SECRET, SECRET + "-owner", "256", "--", str(plain), str(locked)], check=True)

    opened = analyze(client, headers, locked.read_bytes(), password=SECRET)
    assert opened.status_code == 200 and opened.json()["pages"][0]["text"] == "read"
    wrong = analyze(client, headers, locked.read_bytes(), password="wrong")
    assert wrong.status_code == 422 and "wrong" in wrong.json()["detail"]
    assert analyze(client, headers, locked.read_bytes()).status_code == 423


@pytest.mark.parametrize("path, name, mime", [
    ("/analyze", "a.png", "image/png"),
    ("/analyze", "a.pdf", "application/pdf"),
    ("/enhance-image", "a.png", "image/png"),
    ("/convert", "a.odt", "application/vnd.oasis.opendocument.text"),
    ("/rasterize-svg", "a.svg", "image/svg+xml"),
    ("/watermark/embed", "a.png", "image/png"),
    ("/watermark/trace", "a.png", "image/png"),
])
def test_an_upload_over_the_size_limit_is_refused(client, headers, monkeypatch, path, name, mime):
    monkeypatch.setattr(limits, "MAX_UPLOAD_BYTES", 1000)
    response = client.post(path, headers=headers, data={"payload": "ab"}, files={"file": (name, b"x" * 1001, mime)})
    assert response.status_code == 413


@pytest.mark.parametrize("size", [TOO_LONG, TOO_MANY])
@pytest.mark.parametrize("path", ["/analyze", "/enhance-image", "/watermark/embed", "/watermark/trace"])
def test_a_picture_with_huge_dimensions_is_refused(client, headers, path, size):
    huge = encoded(Image.new("1", size))
    response = client.post(path, headers=headers, data={"payload": "ab"}, files={"file": ("a.png", huge, "image/png")})
    assert response.status_code == 413


def test_a_pdf_with_too_many_pages_is_refused(client, headers, monkeypatch):
    monkeypatch.setattr(limits, "MAX_PDF_PAGES", 2)
    assert analyze(client, headers, scan_pdf(pages=3)).status_code == 413


def test_a_huge_pdf_page_is_refused_before_it_is_drawn(client, headers):
    # 200 pixels at 1 DPI is a page 200 inches wide.
    assert analyze(client, headers, scan_pdf(resolution=1.0)).status_code == 413


def test_a_slow_pdf_is_given_up(client, headers, monkeypatch):
    monkeypatch.setattr(limits, "ANALYZE_TIMEOUT_SECONDS", -1)
    assert analyze(client, headers, scan_pdf()).status_code == 504


@pytest.mark.parametrize("svg", [
    b"<svg xmlns='http://www.w3.org/2000/svg' width='100000' height='100'/>",
    b"<svg xmlns='http://www.w3.org/2000/svg' width='500in' height='1in'/>",
    b"<svg xmlns='http://www.w3.org/2000/svg' style='width:100000px;height:100px'/>",
])
def test_a_huge_drawing_is_refused(client, headers, svg):
    response = client.post("/rasterize-svg", headers=headers, files={"file": ("a.svg", svg, "image/svg+xml")})
    assert response.status_code == 413


def test_render_refuses_a_huge_picture_and_does_not_enlarge_past_the_limit(client, headers, monkeypatch):
    import picture
    import render

    body = {"storageKey": "a.png", "watermarkText": "officer"}
    for size in (TOO_LONG, TOO_MANY):
        monkeypatch.setattr(render, "_fetch_from_s3", lambda key: encoded(Image.new("1", size)))
        assert client.post("/render", headers=headers, json=body).status_code == 413

    monkeypatch.setattr(picture, "SHOWN_PIXELS", 333_333)
    monkeypatch.setattr(render, "_fetch_from_s3", lambda key: encoded(Image.new("RGB", (900, 300), "white")))
    drawn = client.post("/render", headers=headers, json=body)
    assert Image.open(io.BytesIO(drawn.content)).width == 1000


def test_render_refuses_a_stored_file_over_the_size_limit(client, headers, monkeypatch):
    import render

    class Store:
        def get_object(self, **kwargs):
            return {"ContentLength": limits.MAX_UPLOAD_BYTES + 1, "Body": io.BytesIO(b"")}

    monkeypatch.setattr(render, "_s3_client", Store)
    response = client.post("/render", headers=headers, json={"storageKey": "a.png"})
    assert response.status_code == 413


@pytest.mark.parametrize("outcome", [subprocess.TimeoutExpired("libreoffice", 1), RuntimeError("secret/path")])
def test_conversion_failures_say_nothing_and_leave_no_files(client, headers, monkeypatch, tmp_path, outcome):
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))

    def fake_run(command, **kwargs):
        os.mkdir(os.path.join(command[-1], "left-over"))
        raise outcome

    monkeypatch.setattr(subprocess, "run", fake_run)
    response = client.post("/convert", headers=headers, files={"file": ("a.odt", b"x", "application/octet-stream")})
    assert response.status_code in (500, 504)
    assert "secret" not in response.text
    assert list(tmp_path.iterdir()) == []
