import os

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("INTERNAL_SERVICE_KEY", "test-key")
from main import app

client = TestClient(app)


@pytest.mark.parametrize("headers", [{}, {"x-internal-service-key": "wrong-key"}])
def test_missing_or_wrong_key_is_401_and_no_inference_runs(monkeypatch, headers):
    def boom(img):
        raise AssertionError("inference ran")

    monkeypatch.setattr(app.state.engine, "detect_and_embed", boom)
    with_file = client.post("/detect-and-embed", headers=headers, files={"file": ("a.jpg", b"x", "image/jpeg")})
    without_file = client.post("/detect-and-embed", headers=headers)
    assert (with_file.status_code, without_file.status_code) == (401, 401)


def test_health_check_needs_no_key():
    assert client.get("/healthz").status_code == 200


@pytest.mark.parametrize("present, previous, accepted", [
    ("old-key", None, {"old-key"}), ("new-key", "old-key", {"old-key", "new-key"}), ("new-key", None, {"new-key"}), ("new-key", "", {"new-key"}),
])
def test_a_change_of_the_key_accepts_the_one_before_until_it_is_removed(monkeypatch, present, previous, accepted):
    monkeypatch.setenv("INTERNAL_SERVICE_KEY", present)
    if previous is None:
        monkeypatch.delenv("INTERNAL_SERVICE_KEY_PREVIOUS", raising=False)
    else:
        monkeypatch.setenv("INTERNAL_SERVICE_KEY_PREVIOUS", previous)
    for sent in ("old-key", "new-key", "old-key,new-key", "old-ke", ""):
        # Without a file the answer is 422 once the key is right, so nothing is read.
        status = client.post("/detect-and-embed", headers={"x-internal-service-key": sent}).status_code
        assert status == (422 if sent in accepted else 401), sent
