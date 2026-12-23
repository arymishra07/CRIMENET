from fastapi.testclient import TestClient
import os
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
from PIL import Image

# The service reads the key when it is imported.
os.environ["INTERNAL_SERVICE_KEY"] = "test-key"
from main import app

client = TestClient(app)
HEADERS = {"x-internal-service-key": "test-key"}

def test_healthz():
    response = client.get("/healthz")
    assert response.status_code == 200

def test_analyze_image():
    # Create a dummy image
    img = Image.new('RGB', (100, 100), color='white')
    buf = BytesIO()
    img.save(buf, format='PNG')
    buf.seek(0)
    
    response = client.post(
        "/analyze",
        headers=HEADERS,
        files={"file": ("test.png", buf.getvalue(), "image/png")}
    )
    assert response.status_code == 200
    data = response.json()
    assert "pages" in data

def test_enhance_image():
    img = Image.new('RGB', (100, 100), color='white')
    buf = BytesIO()
    img.save(buf, format='PNG')
    buf.seek(0)
    
    response = client.post(
        "/enhance-image",
        headers=HEADERS,
        files={"file": ("test.png", buf.getvalue(), "image/png")}
    )
    assert response.status_code == 200
    assert response.headers["X-Enhancement-Tool"] == "cv2-classical"

def test_rasterize_svg():
    svg_content = b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script><circle r='50' cx='50' cy='50' fill='red'/></svg>"
    response = client.post(
        "/rasterize-svg",
        headers=HEADERS,
        files={"file": ("test.svg", svg_content, "image/svg+xml")}
    )
    assert response.status_code == 200

def test_a_drawing_makes_no_request_of_its_own():
    asked = []

    class Recorder(BaseHTTPRequestHandler):
        def do_GET(self):
            asked.append(self.path)
            self.send_response(404)
            self.end_headers()

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Recorder)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}"
    svg = (
        "<svg xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' width='50' height='50'>"
        f"<style>@import url('{address}/style-canary');</style>"
        f"<image xlink:href='{address}/picture-canary' width='9' height='9'/>"
        f"<use xlink:href='{address}/shape-canary#a'/></svg>"
    )
    try:
        client.post("/rasterize-svg", headers=HEADERS, files={"file": ("a.svg", svg.encode(), "image/svg+xml")})
    finally:
        server.shutdown()
        server.server_close()
    assert asked == []

from unittest.mock import patch

def test_watermark_embed_trace():
    # 1. Generate test image
    img = Image.new('RGB', (200, 200), color='white')
    buf = BytesIO()
    img.save(buf, format='PNG')
    buf.seek(0)
    
    # 2. Embed payload
    test_payload = "abcdef1234567890"
    res_embed = client.post(
        "/watermark/embed",
        headers=HEADERS,
        data={"payload": test_payload},
        files={"file": ("test.png", buf.getvalue(), "image/png")}
    )
    assert res_embed.status_code == 200
    assert "image/png" in res_embed.headers["content-type"]
    
    # If the watermark library isn't installed (or fails in test), it returns degraded=1
    # Check if applied, if so, run trace
    if res_embed.headers.get("X-Watermark-Applied") == "dwtDct":
        # 3. Trace it back
        res_trace = client.post(
            "/watermark/trace",
            headers=HEADERS,
            files={"file": ("watermarked.png", res_embed.content, "image/png")}
        )
        assert res_trace.status_code == 200
        data = res_trace.json()
        assert data["payload"] == test_payload
        assert data["confidence"] > 0

@patch('render._fetch_from_s3')
def test_render_endpoint(mock_fetch):
    # Mock S3 to just return a valid blank PNG
    img = Image.new('RGB', (100, 100), color='white')
    buf = BytesIO()
    img.save(buf, format='PNG')
    mock_fetch.return_value = buf.getvalue()
    
    res = client.post(
        "/render",
        headers=HEADERS,
        json={
            "storageKey": "dummy.png",
            "page": 1,
            "watermarkText": "TEST WATERMARK | 1234",
            "classification": "RESTRICTED"
        }
    )
    assert res.status_code == 200
    assert "image/png" in res.headers["content-type"]
    assert res.headers["X-Watermark-Applied"] == "visible"

def test_render_text_page():
    from text_page import lines_of

    mixed = "A red kite was taken. लाल पतंग चोरी हुई।\n" + "long line " * 400 + "\n" + "row\n" * 200
    text = lines_of(mixed.encode("utf-8"), False, 150)
    first = text.draw(1)
    assert first.size == (1240, 1754)
    assert first.convert("L").getextrema()[0] < 100  # something is written on it

    second = text.draw(2)
    assert second.tobytes() != first.tobytes()
    # A page past the end shows the last one; bytes that are not UTF-8 are still drawn.
    assert lines_of(b"caf\xe9", False, 150).draw(9).convert("L").getextrema()[0] < 100


def test_watermark_keeps_its_opacity():
    from render import WATERMARK_OPACITY, _overlay_watermark

    marked = _overlay_watermark(Image.new("RGBA", (600, 400), "white"), "Officer | officer@example.invalid")
    # Red at WATERMARK_OPACITY over white lowers green to 255 - opacity where the text is solid.
    lowest_green = marked.getchannel("G").getextrema()[0]
    assert lowest_green <= 255 - WATERMARK_OPACITY + 5


def test_readable_json_lays_out_one_line_exports():
    from text_page import readable_json
    laid_out = readable_json('{"posts":[{"author":"रवि","text":"Meet at 9"}]}'.encode("utf-8")).decode("utf-8")
    assert laid_out.splitlines()[:3] == ["{", '  "posts": [', "    {"]
    assert '"author": "रवि"' in laid_out
    assert readable_json(b'{"broken": [') == b'{"broken": ['


def test_text_page_keeps_leading_indent():
    from text_page import _wrap, Fonts
    assert list(_wrap('{\n  "a": [\n    1\n  ]\n}', Fonts(20), 800)) == ["{", '  "a": [', "    1", "  ]", "}"]


@patch('render._fetch_from_s3')
def test_a_page_is_drawn_only_from_the_bytes_that_were_received(mock_fetch):
    import hashlib

    buf = BytesIO()
    Image.new('RGB', (100, 100), color='white').save(buf, format='PNG')
    mock_fetch.return_value = buf.getvalue()
    ask = {"storageKey": "working/ev-1/copy.png", "watermarkText": "w", "sha256": hashlib.sha256(buf.getvalue()).hexdigest()}
    assert client.post("/render", headers=HEADERS, json=ask).status_code == 200
    mock_fetch.return_value = buf.getvalue() + b"x"
    assert client.post("/render", headers=HEADERS, json=ask).status_code == 409
