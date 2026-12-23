"""A form is read before the key is looked at, so what one request may hold is limited for everybody."""
import pytest

BIG_TEXT = b"a" * (1024 * 1024 + 1)


@pytest.mark.parametrize("path", ["/analyze", "/watermark/embed", "/pdf-signatures"])
def test_a_huge_text_field_is_refused_while_it_arrives(client, path):
    """CVE-2024-47874: text parts were kept in memory whatever their size."""
    response = client.post(path, files={"payload": (None, BIG_TEXT)})
    assert response.status_code == 400 and "maximum size" in response.json()["detail"]


@pytest.mark.parametrize("body", [b"f=" + BIG_TEXT, b"&".join(b"f=1" for _ in range(1001))], ids=["long", "many"])
def test_a_plain_form_has_the_same_limits(client, body):
    """CVE-2026-54283: the limits were ignored for this kind of form."""
    response = client.post("/analyze", content=body, headers={"content-type": "application/x-www-form-urlencoded"})
    assert response.status_code == 400


def test_a_file_may_still_be_larger_than_a_text_field(client, headers):
    response = client.post("/analyze", headers=headers, files={"file": ("a.png", b"\0" * (3 * 1024 * 1024), "image/png")})
    assert response.status_code == 400 and response.json()["detail"] == "Could not process image"


def test_a_form_without_the_file_names_what_is_missing(client, headers):
    response = client.post("/analyze", headers=headers, files={"other": ("a.png", b"x", "image/png")})
    assert response.status_code == 422 and response.json()["detail"][0]["loc"] == ["body", "file"]


def test_json_is_read_without_its_content_type(client, headers):
    response = client.post("/render", headers=headers, content=b"{}")
    assert response.status_code == 400 and response.json()["detail"] == "storageKey is required"
