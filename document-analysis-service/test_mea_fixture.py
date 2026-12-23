"""The made-up certificate and its private demo root: labelled as a test, good only where the root was put, no key kept."""
import pytest

import mea_fixture
from signature_fixtures import add_page_text


@pytest.fixture(scope="module")
def root():
    return mea_fixture.demo_root()


@pytest.fixture(scope="module")
def made(root):
    return mea_fixture.certificate(root)


@pytest.fixture
def trust(tmp_path, monkeypatch):
    monkeypatch.setenv("SIGNATURE_TRUST_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture
def one(client, headers):
    def run(data):
        response = client.post("/pdf-signatures", headers=headers, files={"file": ("a.pdf", data, "application/pdf")})
        assert response.status_code == 200, response.text
        [signature] = response.json()["signatures"]
        return signature
    return run


def states(signature):
    return signature["bytes"], signature["trust"]["state"], signature["revocation"]["state"], signature["changes"]["state"]


def test_it_is_confirmed_only_by_its_own_root_and_list(root, made, trust, one):
    assert states(one(made[0])) == ("INTACT", "NO_TRUST_DATA", "NOT_CHECKED", "NONE")
    (trust / "demo-root.pem").write_bytes(root.pem())
    assert states(one(made[0])) == ("INTACT", "TRUSTED", "NO_INFORMATION", "NONE")
    (trust / "demo-root.crl").write_bytes(root.crl())
    signature = one(made[0])
    assert states(signature) == ("INTACT", "TRUSTED", "NOT_REVOKED", "NONE")
    assert "NOT REAL" in signature["trust"]["anchor"] and "NOT REAL" in signature["signer"]["issuer"]


def test_another_demo_root_of_the_same_name_does_not_confirm_it(made, trust, one):
    (trust / "demo-root.pem").write_bytes(mea_fixture.demo_root().pem())
    assert one(made[0])["trust"]["state"] != "TRUSTED"


def test_a_cancelled_certificate_and_a_changed_page_are_seen(root, made, trust, one):
    (trust / "demo-root.pem").write_bytes(root.pem())
    (trust / "demo-root.crl").write_bytes(root.crl(revoked=[made[1]]))
    assert one(made[0])["revocation"]["state"] in ("REVOKED", "REVOKED_LATER")
    assert one(add_page_text(made[0], "Passport no: T9999999"))["changes"]["state"] == "NOT_PERMITTED"


def test_the_files_say_that_they_are_a_test_and_hold_no_key(tmp_path):
    folder = tmp_path / "demo"
    mea_fixture.main(str(folder))
    written = {path.name: path.read_bytes() for path in folder.iterdir()}
    assert set(written) == {"certificate.pdf", "demo-root.pem", "demo-root.crl"}
    assert not any(b"PRIVATE KEY" in data for data in written.values())
    assert b"TEST CERTIFICATE - NOT REAL" in written["certificate.pdf"]
    with pytest.raises(FileExistsError):
        mea_fixture.main(str(folder))
