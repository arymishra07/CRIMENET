import pytest
from fastapi.testclient import TestClient
import os

os.environ["INTERNAL_SERVICE_KEY"] = "test-key"
from main import app
from rules import validate_verhoeff, validate_luhn, normalize_mobile, mask_aadhaar
from models import merge_spans

client = TestClient(app)

def test_luhn():
    assert validate_luhn("353456081234566") == True
    assert validate_luhn("353456081234563") == False

def test_verhoeff():
    assert validate_verhoeff("123456789012") == False
    # Example valid Aadhaar: Let's create a known valid one for test
    # e.g., "123456789012" is false, we can mock it or just use a helper if we have a valid one
    # We will test extract with a mocked true valid aadhaar later.

def test_mobile_normalization():
    assert normalize_mobile("9876543210") == "+919876543210"
    assert normalize_mobile("919876543210") == "+919876543210"

def test_extract_kinship_and_vehicle():
    response = client.post("/extract", 
        headers={"x-internal-service-key": "test-key"},
        json={"text": "Ravi S/o Ramesh drove vehicle MH 01 AB 1234 on 12-05-2023."}
    )
    assert response.status_code == 200
    data = response.json()
    
    entities = data["entities"]
    labels = [e["label"] for e in entities]
    
    assert "person" in labels
    assert "vehicle" in labels
    assert "date" in labels
    
    # check date avoidance
    texts = [e["text"] for e in entities if e["label"] == "vehicle"]
    assert "12-05-2023" not in texts

    relations = data["relations"]
    assert any(r["subject"] == "Ravi" and r["predicate"] == "son_of" and r["object"] == "Ramesh" for r in relations)

def test_span_merging():
    e1 = {"start": 0, "end": 5, "text": "Ravi", "label": "person", "confidence": 0.9}
    e2 = {"start": 0, "end": 5, "text": "Ravi", "label": "accused", "confidence": 0.95}
    merged = merge_spans([e1, e2])
    assert len(merged) == 1
    assert merged[0]["label"] == "accused"
