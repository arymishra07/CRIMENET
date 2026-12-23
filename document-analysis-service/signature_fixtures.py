"""Test certificates and signed PDFs, all made during the test run. No key or certificate is stored in the repository."""
import asyncio
import hashlib
import io
import re
from datetime import datetime, timedelta, timezone

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import AuthorityInformationAccessOID, ExtendedKeyUsageOID, NameOID
from pyhanko.keys.internal import translate_pyca_cryptography_cert_to_asn1, translate_pyca_cryptography_key_to_asn1
from pyhanko.pdf_utils import generic
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.writer import PageObject, PdfFileWriter
from pyhanko.sign import signers
from pyhanko.sign.timestamps import DummyTimeStamper
from pyhanko_certvalidator import ValidationContext
from pyhanko_certvalidator.registry import SimpleCertificateStore

NOW = datetime.now(timezone.utc).replace(microsecond=0)
DAY = timedelta(days=1)


class Issuer:
    """A made-up certificate authority. `net` is where its certificates say that more can be fetched."""

    def __init__(self, name="TEST ISSUER - NOT REAL", net="http://127.0.0.1:9"):
        self.net = net
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.name = x509.Name([
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Test data only"),
            x509.NameAttribute(NameOID.COMMON_NAME, name),
        ])
        self.cert = self._build(self.name, self.key, NOW - 3650 * DAY, NOW + 3650 * DAY, ca=True)

    def _build(self, subject, key, start, end, ca=False, purpose=None, points=True, signs=True):
        builder = (
            x509.CertificateBuilder().subject_name(subject).issuer_name(self.name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(start).not_valid_after(end)
            .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
            .add_extension(x509.KeyUsage(
                digital_signature=not ca and signs, content_commitment=not ca and signs, key_encipherment=not signs,
                data_encipherment=False, key_agreement=False, key_cert_sign=ca, crl_sign=ca,
                encipher_only=False, decipher_only=False), critical=True)
        )
        if purpose:
            builder = builder.add_extension(x509.ExtendedKeyUsage([purpose]), critical=True)
        if points and not ca:
            url = x509.UniformResourceIdentifier
            builder = builder.add_extension(x509.CRLDistributionPoints([
                x509.DistributionPoint([url(f"{self.net}/list.crl")], None, None, None)]), critical=False)
            builder = builder.add_extension(x509.AuthorityInformationAccess([
                x509.AccessDescription(AuthorityInformationAccessOID.OCSP, url(f"{self.net}/ocsp")),
                x509.AccessDescription(AuthorityInformationAccessOID.CA_ISSUERS, url(f"{self.net}/issuer.cer")),
            ]), critical=False)
        return builder.sign(self.key, hashes.SHA256())

    def issue(self, name="TEST SIGNER - NOT REAL", start=NOW - 700 * DAY, end=NOW + 365 * DAY, **options):
        key = rsa.generate_private_key(65537, 2048)
        subject = x509.Name([
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Test Office"),
            x509.NameAttribute(NameOID.COMMON_NAME, name),
        ])
        return self._build(subject, key, start, end, **options), key

    def crl(self, revoked=(), made=NOW - DAY, until=NOW + 30 * DAY, when=NOW - 5 * DAY) -> bytes:
        builder = x509.CertificateRevocationListBuilder().issuer_name(self.name).last_update(made).next_update(until)
        for cert in revoked:
            builder = builder.add_revoked_certificate(
                x509.RevokedCertificateBuilder().serial_number(cert.serial_number).revocation_date(when).build())
        return builder.sign(self.key, hashes.SHA256()).public_bytes(serialization.Encoding.DER)

    def pem(self) -> bytes:
        return self.cert.public_bytes(serialization.Encoding.PEM)


def plain_pdf(text="Invoice R17: INR 85000") -> bytes:
    writer = PdfFileWriter()
    writer.insert_page(_page(writer, text))
    return _written(writer)


def _page(writer, text) -> PageObject:
    stream = writer.add_object(generic.StreamObject(stream_data=f"BT /F1 12 Tf 40 100 Td ({text}) Tj ET".encode()))
    font = generic.DictionaryObject({
        generic.pdf_name("/Type"): generic.pdf_name("/Font"), generic.pdf_name("/Subtype"): generic.pdf_name("/Type1"),
        generic.pdf_name("/BaseFont"): generic.pdf_name("/Helvetica")})
    resources = generic.DictionaryObject({
        generic.pdf_name("/Font"): generic.DictionaryObject({generic.pdf_name("/F1"): writer.add_object(font)})})
    return PageObject(contents=stream, media_box=(0, 0, 300, 200), resources=resources)


def signer_of(cert, key, *others):
    """The issuer's certificate travels inside the signature, as it does in real files."""
    store = SimpleCertificateStore()
    store.register_multiple([translate_pyca_cryptography_cert_to_asn1(other) for other in others])
    return signers.SimpleSigner(
        signing_cert=translate_pyca_cryptography_cert_to_asn1(cert),
        signing_key=translate_pyca_cryptography_key_to_asn1(key), cert_registry=store)


def clock(issuer, at, **options) -> DummyTimeStamper:
    cert, key = issuer.issue(name="TEST TIME SERVICE - NOT REAL", purpose=ExtendedKeyUsageOID.TIME_STAMPING, **options)
    return DummyTimeStamper(
        tsa_cert=translate_pyca_cryptography_cert_to_asn1(cert), tsa_key=translate_pyca_cryptography_key_to_asn1(key),
        certs_to_embed=[translate_pyca_cryptography_cert_to_asn1(issuer.cert)], fixed_dt=at)


def sign(pdf: bytes, signer, field="Signature1", timestamper=None, issuer=None, crls=(), **meta) -> bytes:
    """With `crls` the revocation lists of `issuer` go into the file: inside the signature, or beside it for PAdES."""
    if crls:
        meta |= {"embed_validation_info": True, "validation_context": ValidationContext(
            trust_roots=[translate_pyca_cryptography_cert_to_asn1(issuer.cert)], crls=list(crls))}
    metadata = signers.PdfSignatureMetadata(field_name=field, md_algorithm=meta.pop("md_algorithm", "sha256"), **meta)
    writer = IncrementalPdfFileWriter(io.BytesIO(pdf))
    return signers.PdfSigner(metadata, signer=signer, timestamper=timestamper).sign_pdf(writer).getvalue()


def sign_only_a_part(pdf: bytes, signer) -> bytes:
    """A correct signature over the start of the file: it stops 40 bytes after the signature itself."""
    signed = sign(pdf, signer)
    found = re.search(rb"/ByteRange \[(\d+) (\d+) (\d+) (\d+)([ \]]+)", signed)
    first, start = int(found[2]), int(found[3])
    written = f"/ByteRange [0 {first} {start} 40]".encode()
    signed = signed[:found.start()] + written.ljust(found.end() - found.start()) + signed[found.end():]
    digest = hashlib.sha256(signed[:first] + signed[start:start + 40]).digest()
    cms = asyncio.run(signer.async_sign(digest, digest_algorithm="sha256")).dump().hex().encode()
    return signed[:first] + b"<" + cms.ljust(start - first - 2, b"0") + b">" + signed[start:]


def add_page_text(pdf: bytes, text: str) -> bytes:
    """What someone without the signer's key can do: change the page in a later part of the file."""
    writer = IncrementalPdfFileWriter(io.BytesIO(pdf))
    page = writer.root["/Pages"]["/Kids"][0].get_object()
    page[generic.pdf_name("/Contents")] = writer.add_object(
        generic.StreamObject(stream_data=f"BT /F1 12 Tf 40 100 Td ({text}) Tj ET".encode()))
    writer.update_container(page)
    return _written(writer)


def add_text_field(pdf: bytes) -> bytes:
    writer = IncrementalPdfFileWriter(io.BytesIO(pdf))
    page_ref = writer.root["/Pages"].raw_get("/Kids")[0]
    field = writer.add_object(generic.DictionaryObject({
        generic.pdf_name("/Type"): generic.pdf_name("/Annot"), generic.pdf_name("/Subtype"): generic.pdf_name("/Widget"),
        generic.pdf_name("/FT"): generic.pdf_name("/Tx"), generic.pdf_name("/T"): generic.pdf_string("Amount"),
        generic.pdf_name("/Rect"): generic.ArrayObject([generic.NumberObject(n) for n in (40, 40, 200, 60)]),
        generic.pdf_name("/P"): page_ref}))
    page = page_ref.get_object()
    page[generic.pdf_name("/Annots")] = generic.ArrayObject([field])
    writer.update_container(page)
    writer.root[generic.pdf_name("/AcroForm")] = writer.add_object(
        generic.DictionaryObject({generic.pdf_name("/Fields"): generic.ArrayObject([field])}))
    writer.update_root()
    return _written(writer)


def fill_text_field(pdf: bytes, text: str) -> bytes:
    writer = IncrementalPdfFileWriter(io.BytesIO(pdf))
    field = writer.root["/AcroForm"]["/Fields"][0]
    field[generic.pdf_name("/V")] = generic.pdf_string(text)
    writer.update_container(field)
    return _written(writer)


def _written(writer) -> bytes:
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()
