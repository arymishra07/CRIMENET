"""What the service answers to an upload it cannot use, and how much one request may hold."""
import os

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("INTERNAL_SERVICE_KEY", "test-key")
from main import MAX_IMAGE_BYTES, MAX_IMAGE_DIM, app

client = TestClient(app)
BIG_TEXT = b"a" * (1024 * 1024 + 1)


def picture(width, height):
    return cv2.imencode(".png", np.full((height, width), 200, np.uint8))[1].tobytes()


@pytest.mark.parametrize("data, kind, status, detail", [
    (b"\0" * (MAX_IMAGE_BYTES + 1), "image/png", 413, "Image too large."),
    (picture(MAX_IMAGE_DIM + 1, 4), "image/png", 413, "Image dimensions exceed maximum allowed."),
    (picture(60, 60)[:50], "image/png", 400, "Could not decode image."),
    (b"hello", "text/plain", 400, "Invalid file type."),
], ids=["bytes", "width", "damaged", "text"])
def test_unusable_uploads(data, kind, status, detail):
    sent = {"x-internal-service-key": os.environ["INTERNAL_SERVICE_KEY"]}
    response = client.post("/detect-and-embed", headers=sent, files={"file": ("a", data, kind)})
    assert (response.status_code, response.json()["detail"]) == (status, detail)


def test_a_form_without_the_file_names_what_is_missing():
    sent = {"x-internal-service-key": os.environ["INTERNAL_SERVICE_KEY"]}
    response = client.post("/detect-and-embed", headers=sent, files={"other": ("a", b"x", "image/png")})
    assert response.status_code == 422 and response.json()["detail"][0]["loc"] == ["body", "file"]


def test_text_is_refused_while_it_arrives_even_without_a_key():
    """The form is read before the key is looked at. CVE-2024-47874 and CVE-2026-54283: text had no limit there."""
    in_parts = client.post("/detect-and-embed", files={"big": (None, BIG_TEXT)})
    plain = client.post("/detect-and-embed", content=b"f=" + BIG_TEXT, headers={"content-type": "application/x-www-form-urlencoded"})
    assert (in_parts.status_code, plain.status_code) == (400, 400)
