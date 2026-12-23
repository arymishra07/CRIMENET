import os

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("INTERNAL_SERVICE_KEY", "test-key")
import main
from rules import extract_rules

client = TestClient(main.app)
HEADERS = {"x-internal-service-key": os.environ["INTERNAL_SERVICE_KEY"]}


def check_digit(first_eleven: str) -> str:
    """A number that passes the Aadhaar checksum, built at run time."""
    from rules import validate_verhoeff
    return next(first_eleven + d for d in "0123456789" if validate_verhoeff(first_eleven + d))


AADHAAR = check_digit("23456789012")
SPACED = f"{AADHAAR[:4]} {AADHAAR[4:8]} {AADHAAR[8:]}"


def found(text, label):
    return [e for e in extract_rules(text)["entities"] if e["label"] == label]


@pytest.mark.parametrize("written", [
    AADHAAR,
    SPACED,
    SPACED.replace(" ", "-"),
    f"{AADHAAR}@ybl",
])
def test_aadhaar_never_leaves_in_clear(written):
    response = client.post("/extract", headers=HEADERS, json={"text": f"Ravi S/o Ramesh, Aadhaar {written} on file."})
    assert response.status_code == 200
    body = response.text
    assert AADHAAR not in body and SPACED not in body and SPACED.replace(" ", "-") not in body
    assert f"XXXX-XXXX-{AADHAAR[-4:]}" in body


def test_aadhaar_after_another_group_of_digits_is_still_masked():
    response = client.post("/extract", headers=HEADERS, json={"text": f"In 2024 {SPACED} was given."})
    assert SPACED not in response.text
    assert [e["label"] for e in response.json()["entities"]].count("aadhaar") == 1


def test_aadhaar_is_masked_and_matched_by_a_keyed_digest(monkeypatch):
    import hashlib

    [first] = found(f"Aadhaar {SPACED}", "aadhaar")
    [second] = found(f"Aadhaar {AADHAAR}", "aadhaar")
    assert first["text"] == f"XXXX-XXXX-{AADHAAR[-4:]}"
    assert first["normalized"] == second["normalized"]
    assert first["normalized"].startswith(first["text"] + "-")
    assert hashlib.sha256(AADHAAR.encode()).hexdigest()[:8] not in first["normalized"]

    monkeypatch.setenv("INTERNAL_SERVICE_KEY", "another-key")
    [rekeyed] = found(f"Aadhaar {AADHAAR}", "aadhaar")
    assert rekeyed["normalized"] != first["normalized"]


def test_a_number_in_an_old_file_is_still_matched_after_the_service_key_was_changed(monkeypatch):
    [before] = found(f"Aadhaar {AADHAAR}", "aadhaar")
    monkeypatch.setenv("AADHAAR_MATCH_KEY", os.environ["INTERNAL_SERVICE_KEY"])
    monkeypatch.setenv("INTERNAL_SERVICE_KEY", "another-key")
    [after] = found(f"Aadhaar {SPACED}", "aadhaar")
    assert after["normalized"] == before["normalized"]
    # An empty setting is no setting.
    monkeypatch.setenv("AADHAAR_MATCH_KEY", "")
    [fallen_back] = found(f"Aadhaar {AADHAAR}", "aadhaar")
    assert fallen_back["normalized"] != before["normalized"]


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
        for path in ("/extract", "/transliterate"):
            # Without a text the answer is 422 once the key is right, so nothing is read.
            status = client.post(path, headers={"x-internal-service-key": sent}, json={}).status_code
            assert status == (422 if sent in accepted else 401), (path, sent)


def test_aadhaar_is_not_also_a_phone_or_account():
    labels = [e["label"] for e in extract_rules(f"Aadhaar {AADHAAR}")["entities"]]
    assert labels == ["aadhaar"]


@pytest.mark.parametrize("written", [
    "9876543210", "98765 43210", "98765-43210", "987-654-3210", "+91 9876543210",
    "+91 98765 43210", "+91-98765-43210", "+91-9876543210", "+919876543210",
    "091 98765 43210", "09876543210", "098765 43210", "0091 98765 43210", "91 98765 43210",
])
def test_indian_mobile_formats(written):
    if written.startswith("091 "):
        written = "0" + written[4:]
    mobiles = found(f"He used {written} that night.", "mobile")
    assert [m["normalized"] for m in mobiles] == ["+919876543210"]
    assert mobiles[0]["text"] == written


def test_a_number_after_plus_is_a_phone_even_if_it_passes_the_aadhaar_checksum():
    number = check_digit("91987654321")
    entities = client.post("/extract", headers=HEADERS, json={"text": f"Call +{number} now"}).json()["entities"]
    assert [(e["label"], e["normalized"]) for e in entities] == [("mobile", f"+{number}")]


@pytest.mark.parametrize("written", ["+12025550123", "+971501234567", "+6591234567"])
def test_a_number_of_another_country_is_a_phone_and_not_a_bank_account(written):
    assert [e["normalized"] for e in found(f"Incoming from {written} to the shop", "mobile")] == [written]
    assert found(f"Incoming from {written} to the shop", "bank_account") == []


def test_long_digit_runs_are_not_phones():
    assert found("UTR 612345678901 and order 1987654321012", "mobile") == []


@pytest.mark.parametrize("text", [
    "He came on 12 Jan 2026.",
    "Known as 12 Jan 2026 entry.",
    "in 5 Mar 2025",
    "SEEN AS 12 JAN 2026",
    "VALID UP 31 MAR 2026",
    "mh 12 ab 1234 was written",
    "up 12 the 2000 steps",
    "Ref XY 12 AB 1234",
])
def test_dates_words_and_unknown_codes_are_not_plates(text):
    assert found(text, "vehicle") == []


@pytest.mark.parametrize("plate", [
    "MH 01 AB 1234", "MH01AB1234", "UP-32-AB-1234", "DL 1 CAB 1234", "TG 09 EA 4321", "22 BH 1234 AA",
    "DL-3C-AB-1234", "DL 3C AB 1234", "DL3CAB1234",
])
def test_real_plates_are_found(plate):
    assert [e["text"] for e in found(f"Car {plate} left.", "vehicle")] == [plate]


def test_one_vehicle_has_one_spelling():
    for plate in ("DL-3C-AB-1234", "DL 3C AB 1234", "DL3CAB1234", "DL 03 CAB 1234"):
        assert [e["normalized"] for e in found(plate, "vehicle")] == ["DL3CAB1234"]


@pytest.mark.parametrize("scanned, plate", [
    ("MH 12 AB 12O4", "MH12AB1204"), ("MH I2 AB 1234", "MH12AB1234"), ("DLO3CAB1234", "DL3CAB1234"),
])
def test_a_plate_the_scan_misread_is_corrected_but_marked_less_certain(scanned, plate):
    [entity] = found(f"Car {scanned} left.", "vehicle")
    assert (entity["text"], entity["normalized"]) == (scanned, plate)
    assert entity["confidence"] < 1


def test_a_corrected_plate_survives_a_surer_model():
    from models import merge_spans
    text = "Car MH 12 AB 12O4 left."
    [rule] = found(text, "vehicle")
    model = {**rule, "normalized": rule["text"], "confidence": 0.92, "source": "gliner"}
    assert [e["normalized"] for e in merge_spans([model, rule])] == ["MH12AB1204"]
    # A person the rule merely repeats does not displace the model's reading.
    person = {"start": 0, "end": 4, "text": "Ravi", "label": "person", "normalized": "Ravi", "confidence": 0.9, "source": "rule"}
    surer = {**person, "end": 10, "text": "Ravi Kumar", "confidence": 0.95, "source": "gliner"}
    assert merge_spans([person, surer]) == [surer]


@pytest.mark.parametrize("text", ["OR I AM OOPS", "AS 1O JAN 2O26", "UP TO II A OOII", "MH OI AB 1234"])
def test_capitals_with_too_few_digits_are_not_plates(text):
    assert found(text, "vehicle") == []


def relations(text):
    return {(r["subject"], r["predicate"], r["object"]) for r in extract_rules(text)["relations"]}


@pytest.mark.parametrize("text, expected", [
    ("Ravi Kumar called Suresh.", ("Ravi Kumar", "called", "Suresh")),
    ("On Monday Ravi had called one Suresh Yadav at night.", ("Ravi", "called", "Suresh Yadav")),
    ("9876543210 called 9123456780", ("9876543210", "called", "9123456780")),
    ("RAVI CALLED SURESH AT NIGHT", ("RAVI", "called", "SURESH")),
    ("Ravi transferred money to Suresh.", ("Ravi", "transferred_money_to", "Suresh")),
    ("Later Mohd. Irfan transferred Rs. 50,000 to R. K. Sharma.", ("Mohd. Irfan", "transferred_money_to", "R. K. Sharma")),
    ("Anita transferred a sum of ₹5,00,000/- via UPI to the account of Vikas.", ("Anita", "transferred_money_to", "Vikas")),
])
def test_called_and_transferred(text, expected):
    assert relations(text) == {expected}


@pytest.mark.parametrize("text, place", [
    ("Ravi was seen at Karol Bagh with Suresh.", "Karol Bagh"),
    ("Ravi was seen near the railway station on 5 May with Suresh.", "railway station"),
    ("Ravi was seen at 10.30 pm at M.G. Road with his friend Suresh.", "M.G. Road"),
])
def test_seen_at_a_place_with_someone(text, place):
    assert relations(text) == {("Ravi", "seen_at", place), ("Ravi", "seen_with", "Suresh")}


@pytest.mark.parametrize("text", [
    "He called Suresh.",
    "Ravi was called to the station.",
    "Ravi never called Suresh.",
    "RAVI NEVER CALLED SURESH",
    "Ravi transferred the case to Delhi.",
    "Ravi was not seen at Karol Bagh with Suresh.",
    "Ravi was seen at the market with a knife.",
    "Ravi left. Called Suresh",
])
def test_no_relation_where_none_is_stated(text):
    assert relations(text) == set()


def test_text_over_the_limit_is_refused_before_any_processing(monkeypatch):
    def boom(*args, **kwargs):
        raise AssertionError("the text was processed")

    monkeypatch.setattr(main.langdetect, "detect", boom)
    monkeypatch.setattr(main, "extract_rules", boom)
    monkeypatch.setattr(main, "extract_models", boom)

    long_text = "a" * 50_001
    for path in ("/extract", "/transliterate"):
        response = client.post(path, headers=HEADERS, json={"text": long_text})
        assert response.status_code == 422
        assert len(response.text) < 500


def test_text_at_the_limit_is_accepted(monkeypatch):
    monkeypatch.setattr(main, "extract_models", lambda text, lang: [])
    response = client.post("/extract", headers=HEADERS, json={"text": "a " * 25_000})
    assert response.status_code == 200


@pytest.mark.parametrize("headers", [{}, {"x-internal-service-key": "wrong-key"}])
@pytest.mark.parametrize("path", ["/extract", "/transliterate"])
def test_missing_or_wrong_key_is_401_and_nothing_runs(monkeypatch, path, headers):
    def boom(*args, **kwargs):
        raise AssertionError("extraction ran")

    monkeypatch.setattr(main, "extract_rules", boom)
    monkeypatch.setattr(main, "extract_models", boom)
    for payload in ({"text": "Ravi called Suresh"}, {}):
        assert client.post(path, headers=headers, json=payload).status_code == 401


def test_health_checks_need_no_key():
    assert client.get("/healthz").status_code == 200
    assert client.get("/readyz").status_code == 200


def test_an_aadhaar_inside_a_model_finding_is_masked(monkeypatch):
    text = f"Holder of {SPACED}, Delhi"
    finding = {"start": text.index("Delhi"), "end": len(text), "text": f"{SPACED}, Delhi", "label": "location",
               "normalized": f"{SPACED}, Delhi", "confidence": 0.8, "source": "gliner"}
    monkeypatch.setattr(main, "extract_models", lambda t, lang: [finding])
    response = client.post("/extract", headers=HEADERS, json={"text": text})
    assert SPACED not in response.text
    assert [e["label"] for e in response.json()["entities"]] == ["aadhaar", "location"]


@pytest.mark.parametrize("text", ["N.C.R.B", "Under Section 173 B.N.S.S", "P.S. City", "10.30 baje", "see page.pdf", "ravi@example.com"])
def test_abbreviations_are_not_web_addresses(text):
    assert found(text, "url") == []


@pytest.mark.parametrize("address", ["https://example.org/a?b=1", "www.example.com", "example.co.in/login", "http://10.0.0.5.example/x"])
def test_web_addresses_are_found(address):
    assert [e["text"] for e in found(f"He opened {address} at night", "url")] == [address]


@pytest.mark.parametrize("text", ["Floor plan for visitors\n34 halls", "after 12 hours 30 men came", "Officers 5", "5 rsvp cards"])
def test_the_end_of_a_word_is_not_a_sum_of_money(text):
    assert found(text, "amount") == []


@pytest.mark.parametrize("written", ["Rs. 500", "rs 34", "Rs.1,200", "₹500", "500 rs", "2,000 rupees", "Rupees 75"])
def test_sums_of_money_are_found(written):
    assert [e["text"] for e in found(f"He paid {written} for it", "amount")] == [written]


def test_an_officers_number_is_not_a_bank_account():
    assert found("No. (सं.): 112233445 to take up the Investigation", "bank_account") == []
    assert [e["text"] for e in found("Account No: 112233445", "bank_account")] == ["112233445"]
    assert [e["text"] for e in found("खाता संख्या 112233445", "bank_account")] == ["112233445"]
    assert [e["text"] for e in found("paid to 123456789012 on Monday", "bank_account")] == ["123456789012"]


def test_only_rules_run_when_asked(monkeypatch):
    import main
    monkeypatch.setattr(main, "extract_models", lambda *a: pytest.fail("the models ran"))
    reply = main.extract_entities(main.ExtractRequest(text="Complainant 9876543210", rules_only=True), key="k")
    assert [e.label for e in reply.entities] == ["mobile"]


HINDI = "प्रार्थी रमेश कुमार ने बताया कि कल रात मोहन लाल दुकान पर आया था। " * 12


def test_long_hindi_text_goes_to_the_model_in_short_parts_that_cover_all_of_it():
    import models
    parts = models.windows(HINDI)
    assert len(parts) > 3 and all(len(part) <= models.WINDOW for _, part in parts)
    assert all(HINDI[start:start + len(part)] == part for start, part in parts)
    assert all(b[0] < a[0] + len(a[1]) for a, b in zip(parts, parts[1:]))
    assert parts[0][0] == 0 and parts[-1][0] + len(parts[-1][1]) == len(HINDI)
    assert models.windows("word " * 200) == [(0, "word " * 200)]
    assert [start for start, _ in models.windows("क" * 600)] == [0, 250, 500]


def test_a_dense_text_is_cut_before_the_model_drops_its_end():
    import models
    # 1000 characters, as the server sends them, but more signs than the model reads at once.
    table = "1,204.50 | 3/4 | " * 58 + "Paid by R. Solvi"
    parts = models.windows(table)
    assert all(len(models.MODEL_WORD.findall(part)) <= models.MODEL_WORDS for _, part in parts)
    assert parts[-1][1].endswith("R. Solvi") and all(table[start:start + len(part)] == part for start, part in parts)


def test_positions_from_a_part_point_into_the_whole_text(monkeypatch):
    import models

    class Fake:
        def inference(self, parts, labels):
            return [[{"start": p.index("मोहन लाल"), "end": p.index("मोहन लाल") + 8, "text": "मोहन लाल", "label": "person", "score": 0.9}]
                    if "मोहन लाल" in p else [] for p in parts]

    monkeypatch.setattr(models, "gliner_model", Fake())
    ents = models.gliner_entities(HINDI)
    assert len(ents) >= 4 and all(HINDI[e["start"]:e["end"]] == "मोहन लाल" for e in ents)


@pytest.mark.parametrize("text, expected", [
    ("निवेदन है कि प्रार्थिनी आशा देवी पत्नी महेश कुमार निवासी नमूनापुर", ("आशा देवी", "wife_of", "महेश कुमार")),
    ("मैं रमेश पुत्र स्व. सोहन लाल, ग्राम नमूनापुर", ("रमेश", "son_of", "सोहन लाल")),
    ("अभियुक्त विजय कुमार यादव पुत्र श्री राम यादव ने मारा", ("विजय कुमार यादव", "son_of", "राम यादव")),
    ("प्रार्थी दिनेश कुमार s/o मोहन लाल निवासी", ("दिनेश कुमार", "son_of", "मोहन लाल")),
    ("कि सीमा पुत्री हरी राम उम्र 20 वर्ष", ("सीमा", "daughter_of", "हरी राम")),
])
def test_hindi_statements_name_a_person_and_a_relative(text, expected):
    result = extract_rules(text)
    assert [(r["subject"], r["predicate"], r["object"]) for r in result["relations"]] == [expected]
    people = [e for e in result["entities"] if e["label"] == "person"]
    assert [e["normalized"] for e in people] == [expected[0], expected[2]]
    assert all(text[e["start"]:e["end"]] == e["text"] for e in people)


@pytest.mark.parametrize("text", [
    "मेरी पत्नी घर पर थी", "राम की पत्नी सीता घर आई", "अपने पुत्र मोहन के साथ", "पुत्र", "पत्नी का नाम सीता",
    "वह बहुत तेज गाड़ी चलाकर आया पुत्र मोहन", "सुपुत्रों ने कहा",
])
def test_hindi_words_for_relatives_alone_name_nobody(text):
    assert extract_rules(text)["relations"] == []
