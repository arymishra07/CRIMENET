"""A made-up certificate in the manner of a reply from a ministry, and the private demo root that signs it.

TEST ONLY. No government issued it and none was asked. Everything is made when it is needed. The keys stay in memory
and are never written, so nothing can be signed with this root later. Never put the root into the folder of approved
issuers of a real server: the server treats an issuer named "NOT REAL" as a test, and refuses it in production.

    python mea_fixture.py <new folder>     writes certificate.pdf, demo-root.pem and demo-root.crl
"""
import sys
from pathlib import Path

from signature_fixtures import NOW, Issuer, plain_pdf, sign, signer_of

ROOT_NAME = "TEST MEA-STYLE DEMO ROOT - NOT REAL"
FIELDS = {
    "Certificate no": "TEST-MEA-0001",
    "Passport no": "T0000001",
    "Name": "INVENTED HOLDER",
    "Date of issue": "05/01/2026",
}
LABEL = ("TEST CERTIFICATE - NOT REAL", "Issued by no government. All data is invented.")
NEXT_LINE = ") Tj 0 -16 Td ("


def demo_root() -> Issuer:
    return Issuer(name=ROOT_NAME)


def certificate(root: Issuer, fields=None) -> tuple[bytes, object]:
    """The signed PDF, and the certificate it was signed with so that a test can cancel it."""
    lines = [*LABEL, *(f"{name}: {value}" for name, value in (fields or FIELDS).items())]
    signing, key = root.issue(name="TEST MEA-STYLE SIGNER - NOT REAL")
    return sign(plain_pdf(NEXT_LINE.join(lines)), signer_of(signing, key, root.cert)), signing


def main(folder: str) -> None:
    target = Path(folder)
    target.mkdir()  # never into a folder that is there already
    root = demo_root()
    (target / "certificate.pdf").write_bytes(certificate(root)[0])
    (target / "demo-root.pem").write_bytes(root.pem())
    (target / "demo-root.crl").write_bytes(root.crl())
    print(f"TEST data only, made {NOW:%Y-%m-%d}: {target}")


if __name__ == "__main__":
    main(*sys.argv[1:])
