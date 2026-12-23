"""What a signature in a PDF does and does not show. Every certificate here is made for the run by a test issuer."""
import hashlib
import io
import os
import socket
import threading

import pytest
from PIL import Image
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.pdf_utils.writer import copy_into_new_writer
from pyhanko.sign.fields import MDPPerm, SigSeedSubFilter
from pyhanko.sign.signers import PdfTimeStamper

import limits
import signatures
from conftest import encoded
from signature_fixtures import (
    DAY, NOW, Issuer, add_page_text, add_text_field, clock, fill_text_field, plain_pdf, sign, sign_only_a_part,
    signer_of)


@pytest.fixture(scope="module")
def issuer():
    return Issuer()


@pytest.fixture(scope="module")
def pair(issuer):
    return issuer.issue()


@pytest.fixture
def signer(issuer, pair):
    return signer_of(*pair, issuer.cert)


@pytest.fixture
def trust(tmp_path, monkeypatch):
    """The folder an administrator fills. Empty at the start of each test."""
    monkeypatch.setenv("SIGNATURE_TRUST_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture
def trusted(trust, issuer):
    (trust / "test-issuer.pem").write_bytes(issuer.pem())
    return trust


@pytest.fixture
def post(client, headers):
    return lambda data: client.post("/pdf-signatures", headers=headers, files={"file": ("a.pdf", data, "application/pdf")})


@pytest.fixture
def check(post):
    def run(data):
        response = post(data)
        assert response.status_code == 200, response.text
        return response.json()
    return run


@pytest.fixture
def only(check):
    def run(data):
        [signature] = check(data)["signatures"]
        assert signature["problem"] is None
        return signature
    return run


# The second file has a small format mistake, as many scanned files have.
@pytest.mark.parametrize("make", [plain_pdf, lambda: encoded(Image.new("RGB", (200, 200), "white"), "PDF")])
def test_a_file_without_signatures(check, trusted, make):
    data = make()
    answer = check(data)
    assert answer["signatures"] == [] and answer["looseSignatureData"] is False
    assert answer["sha256"] == hashlib.sha256(data).hexdigest()
    assert answer["tool"] == "pyHanko" and answer["toolVersion"].startswith("0.38.2")


def test_each_answer_for_a_signature_from_a_trusted_issuer(check, trusted, signer, pair):
    data = sign(plain_pdf(), signer)
    answer = check(data)
    [found] = answer["signatures"]
    assert found["kind"] == "SIGNATURE" and found["field"] == "Signature1"
    assert found["coverage"] == {"state": "WHOLE_FILE", "signedBytes": found["coverage"]["signedBytes"], "bytesAfter": 0, "laterUpdates": 0}
    assert found["bytes"] == "INTACT"
    assert found["trust"]["state"] == "TRUSTED" and "TEST ISSUER" in found["trust"]["anchor"]
    assert found["changes"]["state"] == "NONE"
    assert found["revocation"] == {"state": "NO_INFORMATION", "revokedAt": None}
    assert found["time"]["timestamp"] == "NONE" and found["time"]["claimed"].endswith("+00:00")
    assert found["signer"]["name"] == "TEST SIGNER - NOT REAL" and found["signer"]["organisation"] == "Test Office"
    assert found["signer"]["authority"] == "NOT_ESTABLISHED"
    assert answer["trustData"]["certificates"] == 1
    # Nothing in the answer sums it up as real or not.
    assert not {"valid", "genuine", "authentic", "verified", "verdict"} & (set(answer) | set(found))


def test_without_trust_data_nothing_is_trusted(only, trust, signer):
    found = only(sign(plain_pdf(), signer))
    assert found["bytes"] == "INTACT"
    assert found["trust"] == {"state": "NO_TRUST_DATA", "anchor": None}


def test_no_folder_set_means_no_trust_data(only, monkeypatch, signer):
    monkeypatch.delenv("SIGNATURE_TRUST_DIR", raising=False)
    assert only(sign(plain_pdf(), signer))["trust"]["state"] == "NO_TRUST_DATA"


def test_the_issuer_inside_the_file_is_not_trusted_for_being_there(only, trust, signer):
    (trust / "other.pem").write_bytes(Issuer("TEST ISSUER TWO - NOT REAL").pem())
    found = only(sign(plain_pdf(), signer))
    assert found["bytes"] == "INTACT" and found["trust"]["state"] == "UNKNOWN_ISSUER"


def test_an_issuer_with_the_same_name_and_another_key_is_not_the_trusted_one(only, trusted):
    double = Issuer()
    found = only(sign(plain_pdf(), signer_of(*double.issue(), double.cert)))
    assert found["trust"]["state"] != "TRUSTED"


def test_an_expired_certificate(only, trusted, issuer):
    old = issuer.issue(start=NOW - 700 * DAY, end=NOW - 10 * DAY)
    found = only(sign(plain_pdf(), signer_of(*old, issuer.cert)))
    assert found["trust"]["state"] == "EXPIRED" and found["bytes"] == "INTACT"


def test_a_timestamp_from_a_trusted_service_settles_when_it_was_signed(only, trusted, issuer):
    old = issuer.issue(start=NOW - 700 * DAY, end=NOW - 10 * DAY)
    at = NOW - 30 * DAY
    found = only(sign(plain_pdf(), signer_of(*old, issuer.cert), timestamper=clock(issuer, at)))
    assert found["time"]["timestamp"] == "TRUSTED" and found["time"]["timestampAt"] == at.isoformat()
    assert found["trust"]["state"] == "TRUSTED"


def test_a_timestamp_from_an_unknown_service_settles_nothing(only, trusted, issuer):
    old = issuer.issue(start=NOW - 700 * DAY, end=NOW - 10 * DAY)
    stamp = clock(Issuer("TEST TIME ISSUER - NOT REAL"), NOW - 30 * DAY)
    found = only(sign(plain_pdf(), signer_of(*old, issuer.cert), timestamper=stamp))
    assert found["time"]["timestamp"] == "NOT_TRUSTED" and found["trust"]["state"] == "EXPIRED"


def test_a_certificate_made_for_something_else(only, trusted, issuer):
    other = issuer.issue(signs=False)
    assert only(sign(plain_pdf(), signer_of(*other, issuer.cert)))["trust"]["state"] == "NOT_FOR_SIGNING"


@pytest.mark.parametrize("subfilter", [SigSeedSubFilter.ADOBE_PKCS7_DETACHED, SigSeedSubFilter.PADES])
def test_revocation_lists_inside_the_file(only, trusted, issuer, signer, subfilter):
    data = sign(plain_pdf(), signer, issuer=issuer, crls=[issuer.crl()], subfilter=subfilter)
    assert only(data)["revocation"] == {"state": "NOT_REVOKED", "revokedAt": None}


def test_a_revocation_list_that_is_out_of_date(only, trusted, issuer, signer):
    (trusted / "old.crl").write_bytes(issuer.crl(made=NOW - 60 * DAY, until=NOW - 30 * DAY))
    found = only(sign(plain_pdf(), signer))
    assert found["revocation"]["state"] == "NOT_USABLE" and found["trust"]["state"] == "TRUSTED"


def test_a_revoked_certificate(only, trusted, issuer, pair, signer):
    (trusted / "now.crl").write_bytes(issuer.crl(revoked=[pair[0]]))
    found = only(sign(plain_pdf(), signer))
    assert found["revocation"] == {"state": "REVOKED", "revokedAt": (NOW - 5 * DAY).isoformat()}
    assert found["bytes"] == "INTACT"


def test_a_certificate_revoked_after_a_timestamped_signature(only, trusted, issuer, pair, signer):
    (trusted / "now.crl").write_bytes(issuer.crl(revoked=[pair[0]]))
    before, after = (sign(plain_pdf(), signer, timestamper=clock(issuer, NOW - days * DAY)) for days in (30, 2))
    assert only(before)["revocation"] == {"state": "REVOKED_LATER", "revokedAt": (NOW - 5 * DAY).isoformat()}
    assert only(after)["revocation"]["state"] == "REVOKED"


def test_revocation_is_not_judged_without_a_trusted_issuer(only, trust, issuer, pair, signer):
    (trust / "now.crl").write_bytes(issuer.crl(revoked=[pair[0]]))
    assert only(sign(plain_pdf(), signer))["revocation"]["state"] == "NOT_CHECKED"


def test_a_second_signature_is_a_permitted_later_change(check, trusted, issuer, signer):
    second = signer_of(*issuer.issue(name="TEST SECOND SIGNER - NOT REAL"), issuer.cert)
    first, later = check(sign(sign(plain_pdf(), signer), second, field="Signature2"))["signatures"]
    assert first["coverage"]["state"] == "WHOLE_REVISION" and first["coverage"]["laterUpdates"] == 1
    assert first["coverage"]["bytesAfter"] > 0 and first["bytes"] == "INTACT"
    assert first["changes"] == {"state": "PERMITTED", "kind": "FORM_OR_SIGNATURE"}
    assert later["coverage"]["state"] == "WHOLE_FILE" and later["changes"]["state"] == "NONE"


def test_a_signature_that_forbids_changes(only, trusted, signer):
    """The same later change, filling a field, is allowed after an ordinary signature and not after this one."""
    form = add_text_field(plain_pdf())
    ordinary = fill_text_field(sign(form, signer), "INR 25000")
    locked = fill_text_field(sign(form, signer, certify=True, docmdp_permissions=MDPPerm.NO_CHANGES), "INR 25000")
    assert only(ordinary)["changes"] == {"state": "PERMITTED", "kind": "FORM_OR_SIGNATURE"}
    assert only(locked)["changes"] == {"state": "NOT_PERMITTED", "kind": None}


def test_a_timestamp_over_the_whole_file_is_listed_as_one(check, trusted, issuer, signer):
    at = NOW - 3 * DAY
    out = io.BytesIO(sign(plain_pdf(), signer))
    PdfTimeStamper(clock(issuer, at)).timestamp_pdf(IncrementalPdfFileWriter(out), "sha256", in_place=True)
    first, stamp = check(out.getvalue())["signatures"]
    assert first["changes"] == {"state": "PERMITTED", "kind": "CHECKING_DATA"}
    assert stamp["kind"] == "TIMESTAMP" and stamp["bytes"] == "INTACT" and stamp["trust"]["state"] == "TRUSTED"
    assert stamp["time"] == {"claimed": None, "timestamp": "TRUSTED", "timestampAt": at.isoformat()}


def test_page_text_changed_after_signing(only, trusted, signer):
    """The signed bytes are all there and untouched; the page that opens shows something else."""
    found = only(add_page_text(sign(plain_pdf(), signer), "Invoice R17: INR 25000"))
    assert found["bytes"] == "INTACT" and found["coverage"]["state"] == "WHOLE_REVISION"
    assert found["changes"] == {"state": "NOT_PERMITTED", "kind": None}


def test_signed_bytes_changed(only, trusted, signer):
    data = sign(plain_pdf(), signer)
    assert data.count(b"85000") == 1
    found = only(data.replace(b"85000", b"25000"))
    assert found["bytes"] == "CHANGED"
    # The certificate is still what it is. That is why the answers are kept apart.
    assert found["trust"]["state"] == "TRUSTED"


def test_a_signature_over_only_a_part_of_the_file(only, trusted, signer):
    found = only(sign_only_a_part(plain_pdf(), signer))
    assert found["bytes"] == "INTACT"
    assert found["coverage"]["state"] == "PART_OF_FILE" and found["coverage"]["bytesAfter"] > 0
    assert found["changes"]["state"] == "NOT_DETERMINED"


def test_an_old_fingerprint_method_proves_little(only, trusted, signer):
    assert only(sign(plain_pdf(), signer, md_algorithm="sha1"))["bytes"] == "WEAK_METHOD"


def test_a_signature_kind_that_cannot_be_checked_is_not_left_out(check, trusted, signer):
    data = sign(plain_pdf(), signer, subfilter=SigSeedSubFilter.ADOBE_PKCS7_DETACHED)
    [found] = check(data.replace(b"/adbe.pkcs7.detached", b"/adbe.x509.rsa_sha1 "))["signatures"]
    assert found["problem"] == "UNSUPPORTED"
    assert found["bytes"] == "NOT_CHECKED" and found["trust"]["state"] == "NOT_CHECKED"


def test_a_broken_signature_is_not_left_out(check, trusted, signer):
    data = sign(plain_pdf(), signer)
    at = data.index(b"/Contents <") + len(b"/Contents <")
    [found] = check(data[:at] + b"00" * 40 + data[at + 80:])["signatures"]
    assert found["problem"] == "UNREADABLE"


def test_a_signature_no_field_points_to_is_mentioned(check, trusted, signer):
    answer = check(sign(plain_pdf(), signer).replace(b"/AcroForm", b"/AcroGone"))
    assert answer["signatures"] == [] and answer["looseSignatureData"] is True


@pytest.mark.parametrize("damage", [
    lambda data: data[: len(data) // 2],
    lambda data: data.replace(b"startxref", b"startxxxx"),
    lambda data: b"%PDF-1.7\nnothing",
    lambda data: b"",
])
def test_a_damaged_file_is_an_error_and_not_unsigned(post, trusted, signer, damage):
    response = post(damage(sign(plain_pdf(), signer)))
    assert response.status_code == 422 and "signatures" not in response.json()


def locked_pdf(password: str) -> bytes:
    writer = copy_into_new_writer(PdfFileReader(io.BytesIO(plain_pdf())))
    writer.encrypt("test-owner", password)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def test_a_file_with_a_password_is_an_error(post, check, trusted):
    response = post(locked_pdf("test-user"))
    assert response.status_code == 422 and "password" in response.json()["detail"]
    # One that only limits printing opens for everybody.
    assert check(locked_pdf(""))["signatures"] == []


def test_nothing_is_fetched(only, trust, monkeypatch):
    """The certificates name addresses for revocation lists and for the issuer. A listener there hears nothing."""
    calls = []
    with socket.create_server(("127.0.0.1", 0)) as listener:
        listener.settimeout(3)

        def listen():
            try:
                calls.append(listener.accept())
            except OSError:
                pass

        thread = threading.Thread(target=listen)
        thread.start()
        issuer = Issuer(net=f"http://127.0.0.1:{listener.getsockname()[1]}")
        (trust / "issuer.pem").write_bytes(issuer.pem())
        # Without its issuer's certificate in the file there is a reason to go and fetch it.
        found = only(sign(plain_pdf(), signer_of(*issuer.issue()), timestamper=clock(issuer, NOW)))
        thread.join()
    assert calls == []
    assert found["trust"]["state"] == "TRUSTED" and found["revocation"]["state"] == "NO_INFORMATION"


def test_the_checker_cannot_open_a_connection():
    code = "import signature_check as s, socket; s.lock_down(); socket.create_connection(('127.0.0.1', 9))"
    result = signatures.run_python(["-c", code], 20)
    assert result.returncode != 0 and b"No network" in result.stderr


def test_the_checker_is_given_no_secrets(monkeypatch):
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "not-a-real-one")
    result = signatures.run_python(["-c", "import os; print(sorted(os.environ))"], 20)
    assert b"KEY" not in result.stdout


@pytest.mark.parametrize("name, content", [("broken.pem", b"-----BEGIN CERTIFICATE-----\nAA=="), ("broken.cer", b"text"), ("broken.crl", b"text")])
def test_broken_trust_data_stops_the_check(post, trusted, signer, name, content):
    (trusted / name).write_bytes(content)
    response = post(sign(plain_pdf(), signer))
    assert response.status_code == 503 and "trust" in response.json()["detail"]


def test_a_missing_trust_folder_stops_the_check(post, trust, monkeypatch, signer):
    monkeypatch.setenv("SIGNATURE_TRUST_DIR", str(trust / "missing"))
    assert post(sign(plain_pdf(), signer)).status_code == 503


def test_limits_on_size_time_and_number(post, trusted, monkeypatch, signer):
    data = sign(plain_pdf(), signer)
    monkeypatch.setattr(limits, "MAX_SIGNATURES", 0)
    assert post(data).status_code == 413
    monkeypatch.setattr(limits, "SIGNATURE_TIMEOUT_SECONDS", 0.05)
    assert post(data).status_code == 504
    monkeypatch.setattr(limits, "MAX_UPLOAD_BYTES", 100)
    assert post(data).status_code == 413


def test_a_file_that_unpacks_to_a_huge_size_is_given_up(post, trusted):
    """A small object stream that says it holds gigabytes."""
    import zlib

    packed = zlib.compress(b"0" * (300 * 1024 * 1024), 9)
    head = b"%PDF-1.7\n"
    body = b"1 0 obj\n<</Type/XRef/Size 2/W[1 2 1]/Root 1 0 R/Filter/FlateDecode/Length " + str(len(packed)).encode()
    data = head + body + b">>\nstream\n" + packed + b"\nendstream\nendobj\nstartxref\n9\n%%EOF"
    assert post(data).status_code == 413


def test_deep_nesting_is_given_up(post, trusted):
    whole = plain_pdf()
    data = whole.replace(b"/Root", b"/Deep " + b"[" * 100_000 + b"]" * 100_000 + b"/Root")
    assert len(data) == len(whole) + 200_006
    assert post(data).status_code == 413


def test_the_stored_file_is_only_read(check, trusted, signer, monkeypatch):
    """The checker works on a copy it cannot write to, and says which bytes it looked at."""
    data = sign(plain_pdf(), signer)
    seen = {}
    real = signatures.run_python

    def spy(arguments, timeout):
        path = arguments[1]
        result = real(arguments, timeout)
        with open(path, "rb") as copy:
            seen["after"] = copy.read()
        seen["path"] = path
        return result

    monkeypatch.setattr(signatures, "run_python", spy)
    assert check(data)["sha256"] == hashlib.sha256(seen["after"]).hexdigest() == hashlib.sha256(data).hexdigest()
    assert not os.path.exists(seen["path"])


def test_the_key_is_required(client):
    assert client.post("/pdf-signatures", files={"file": ("a.pdf", b"x", "application/pdf")}).status_code == 401
