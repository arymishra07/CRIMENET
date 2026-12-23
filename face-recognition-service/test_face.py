import pytest
from fastapi.testclient import TestClient
import os

os.environ["INTERNAL_SERVICE_KEY"] = "test-key"
from main import app

client = TestClient(app)

def test_healthz():
    response = client.get("/healthz")
    assert response.status_code == 200

def test_extract_missing_key():
    response = client.post("/detect-and-embed", files={"file": ("test.jpg", b"fake", "image/jpeg")})
    assert response.status_code == 401

def test_extract_invalid_key():
    response = client.post("/detect-and-embed", headers={"x-internal-service-key": "wrong-key"}, files={"file": ("test.jpg", b"fake", "image/jpeg")})
    assert response.status_code == 401