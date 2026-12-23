"""
Checks the signatures inside one PDF. Runs as a process of its own, started by signatures.py, because a
hostile file may make it hang or eat memory:  python signature_check.py <pdf> <trust folder or ""> <most signatures>

It answers separate questions and never sums them up. A signature shows that bytes did not change since
somebody held a key. It does not show that this person was allowed to sign, or that what the file says is true.
"""
import asyncio
import hashlib
import json
import logging
import os
import socket
import sys
import unicodedata

from asn1crypto import crl as asn1_crl
from cryptography.exceptions import UnsupportedAlgorithm
from pyhanko.keys.pemder import load_certs_from_pemder_data
from pyhanko.pdf_utils.crypt.api import AuthStatus
from pyhanko.pdf_utils.misc import PdfDecodeLimitError, PdfReadError
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign.ades.report import AdESIndeterminate as Problem
from pyhanko.sign.diff_analysis import DiffResult, ModificationLevel
from pyhanko.sign.fields import SigSeedSubFilter, enumerate_sig_fields
from pyhanko.sign.general import find_unique_cms_attribute, NonexistentAttributeError
from pyhanko.sign.validation.dss import DocumentSecurityStore
from pyhanko.sign.validation.errors import NoDSSFoundError
from pyhanko.sign.validation.generic_cms import collect_timing_info
from pyhanko.sign.validation.pdf_embedded import (
    EmbeddedPdfSignature, async_validate_pdf_signature, async_validate_pdf_timestamp)
from pyhanko.sign.validation.settings import KeyUsageConstraints
from pyhanko.sign.validation.status import SignatureCoverageLevel
from pyhanko.version import __version__ as pyhanko_version
from pyhanko_certvalidator import CertificateValidator, ValidationContext
from pyhanko_certvalidator.errors import RevokedError, ValidationError
from pyhanko_certvalidator.version import __version__ as certvalidator_version

MAX_MEMORY_BYTES = 1536 * 1024 * 1024
MAX_CPU_SECONDS = 120
CERTIFICATES, REVOCATION_LISTS = (".pem", ".crt", ".cer", ".der"), (".crl",)
SIGNATURE_KINDS = (SigSeedSubFilter.ADOBE_PKCS7_DETACHED.value, SigSeedSubFilter.PADES.value)
TIMESTAMP_KIND = SigSeedSubFilter.ETSI_RFC3161.value
# Fingerprints that two different documents can be made to share.
WEAK_METHODS = {"md2", "md4", "md5", "sha1"}
# Every signature names the bytes it covers under this key, and it cannot be compressed.
SIGNATURE_BYTES = b"/ByteRange"
MAY_SIGN = KeyUsageConstraints(key_usage={"digital_signature", "non_repudiation"}, match_all_key_usages=False)

COVERAGE = {
    SignatureCoverageLevel.ENTIRE_FILE: "WHOLE_FILE",
    SignatureCoverageLevel.ENTIRE_REVISION: "WHOLE_REVISION",
    SignatureCoverageLevel.CONTIGUOUS_BLOCK_FROM_START: "PART_OF_FILE",
    SignatureCoverageLevel.UNCLEAR: "UNCLEAR",
}
LATER_CHANGES = {ModificationLevel.LTA_UPDATES: "CHECKING_DATA", ModificationLevel.FORM_FILLING: "FORM_OR_SIGNATURE"}
TRUST_PROBLEMS = {
    Problem.NO_CERTIFICATE_CHAIN_FOUND: "UNKNOWN_ISSUER",
    Problem.CHAIN_CONSTRAINTS_FAILURE: "NOT_FOR_SIGNING",
    Problem.OUT_OF_BOUNDS_NO_POE: "EXPIRED",
    Problem.CRYPTO_CONSTRAINTS_FAILURE: "WEAK_METHOD",
    Problem.CRYPTO_CONSTRAINTS_FAILURE_NO_POE: "WEAK_METHOD",
}


class Refused(Exception):
    """The check cannot be made. The code says why; signatures.py has the words."""


def lock_down() -> None:
    """No network, whatever a library or a certificate asks for, and no more memory or time than one file needs."""
    import resource

    def refuse(*_args, **_kwargs):
        raise OSError("No network in the signature check")

    socket.getaddrinfo = refuse
    for name in ("connect", "connect_ex", "sendto", "bind"):
        setattr(socket.socket, name, refuse)
    resource.setrlimit(resource.RLIMIT_AS, (MAX_MEMORY_BYTES, MAX_MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_CPU, (MAX_CPU_SECONDS, MAX_CPU_SECONDS))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))


class TrustData:
    """What an administrator put in the trust folder. Nothing from the operating system or from the PDF is added."""

    def __init__(self, folder: str):
        self.roots, self.crls = [], []
        if not folder:
            self.sha256 = None
            return
        digest = hashlib.sha256()
        try:
            for name in sorted(os.listdir(folder)):
                ending = os.path.splitext(name)[1].lower()
                if ending not in CERTIFICATES + REVOCATION_LISTS:
                    continue
                with open(os.path.join(folder, name), "rb") as file:
                    data = file.read()
                digest.update(hashlib.sha256(data).digest())
                if ending in CERTIFICATES:
                    found = list(load_certs_from_pemder_data(data))
                    for cert in found:
                        cert.public_key.native, cert.subject.native  # read now, so that a broken file is noticed
                    if not found:
                        raise ValueError
                    self.roots += found
                else:
                    revoked = asn1_crl.CertificateList.load(data, strict=True)
                    revoked["tbs_cert_list"]["issuer"].native
                    self.crls.append(revoked)
        except Exception as error:
            raise Refused("TRUST_DATA") from error
        self.sha256 = digest.hexdigest() if self.roots or self.crls else None


def shown(text, longest=200):
    """Names come from the file. Hidden and direction-changing characters could make one look like another."""
    if text is None:
        return None
    if isinstance(text, list):
        text = ", ".join(str(part) for part in text)
    kept = "".join(" " if unicodedata.category(c) in ("Cc", "Zl", "Zp") else c for c in str(text)
                   if unicodedata.category(c) not in ("Cf", "Cs", "Co"))
    return " ".join(kept.split())[:longest] or None


def when(moment):
    """Without an offset when the file gave none."""
    return moment.isoformat() if moment else None


def signer_of(cert) -> dict:
    subject, issuer = cert.subject.native, cert.issuer.native
    return {
        "name": shown(subject.get("common_name") or cert.subject.human_friendly),
        "organisation": shown(subject.get("organization_name")),
        "issuer": shown(issuer.get("common_name") or cert.issuer.human_friendly),
        "serial": format(cert.serial_number, "x")[:64],
        "certificateSha256": cert.sha256.hex(),
        "validFrom": when(cert.not_valid_before),
        "validTo": when(cert.not_valid_after),
        # Software cannot know whether this person was allowed to sign for the office named.
        "authority": "NOT_ESTABLISHED",
    }


class FileCheck:
    def __init__(self, reader, size: int, trust: TrustData):
        self.reader, self.size, self.trust = reader, size, trust
        self.certs, self.crls, self.ocsps = [], list(trust.crls), []
        try:
            store = DocumentSecurityStore.read_dss(reader)
        except NoDSSFoundError:
            return
        self.certs = list(store.load_certs())
        added = store.as_validation_context({"trust_roots": []})
        self.crls += added.crls
        self.ocsps += added.ocsps

    def _context(self, sig, revocation: str, moment=None) -> ValidationContext:
        crls, ocsps = self._revocation_data(sig)
        return ValidationContext(
            trust_roots=self.trust.roots, other_certs=self.certs + sig.other_embedded_certs, crls=crls, ocsps=ocsps,
            revocation_mode=revocation, moment=moment, retroactive_revinfo=moment is not None, allow_fetching=False)

    def _revocation_data(self, sig):
        try:
            inside = find_unique_cms_attribute(sig.signer_info["signed_attrs"], "adobe_revocation_info_archival")
        except NonexistentAttributeError:
            return self.crls, self.ocsps
        return self.crls + list(inside["crl"] or ()), self.ocsps + list(inside["ocsp"] or ())

    async def _revocation(self, sig, cert, moment=None, others=()) -> dict:
        crls, ocsps = self._revocation_data(sig)
        if cert.dump() in {root.dump() for root in self.trust.roots}:
            crls = ocsps = []
        if not crls and not ocsps:
            return {"state": "NO_INFORMATION", "revokedAt": None}
        try:
            context = self._context(sig, "require", moment)
            await CertificateValidator(cert, list(others), context).async_validate_path()
        except RevokedError as error:
            if not error.is_side_validation:
                return {"state": "REVOKED", "revokedAt": when(error.revocation_dt)}
        except ValidationError:
            pass
        else:
            return {"state": "NOT_REVOKED", "revokedAt": None}
        return {"state": "NOT_USABLE", "revokedAt": None}

    def _coverage(self, sig) -> dict:
        ranges = [int(value) for value in sig.byte_range]
        after = self.size - sum(ranges[-2:])
        return {
            "state": COVERAGE[sig.coverage],
            "signedBytes": max(0, sum(ranges[1::2])),
            "bytesAfter": max(0, after),
            "laterUpdates": self.reader.xrefs.total_revisions - 1 - sig.signed_revision,
        }

    @staticmethod
    def _changes(sig) -> dict:
        if sig.coverage < SignatureCoverageLevel.ENTIRE_REVISION:
            return {"state": "NOT_DETERMINED", "kind": None}
        summary = sig.summarise_integrity_info()
        level = getattr(summary["diff_result"], "modification_level", None)
        if not isinstance(summary["diff_result"], DiffResult) or not summary["docmdp_ok"]:
            return {"state": "NOT_PERMITTED", "kind": None}
        if level == ModificationLevel.NONE:
            return {"state": "NONE", "kind": None}
        return {"state": "PERMITTED", "kind": LATER_CHANGES.get(level)}

    @staticmethod
    def _bytes(sig, status) -> str:
        if not status.intact:
            return "CHANGED"
        if not status.valid:
            return "INVALID"
        return "WEAK_METHOD" if {sig.md_algorithm, sig.external_md_algorithm} & WEAK_METHODS else "INTACT"

    def _trust(self, cert, status) -> dict:
        problem = status.trust_problem_indic
        if not self.trust.roots:
            state = "NO_TRUST_DATA"
        elif not status.valid:
            state = "NOT_CHECKED"
        elif problem is None and status.validation_path is not None:
            anchor = status.validation_path.trust_anchor.authority.name.human_friendly
            return {"state": "TRUSTED", "anchor": shown(anchor)}
        elif problem == Problem.CHAIN_CONSTRAINTS_FAILURE and cert.self_signed != "no":
            state = "UNKNOWN_ISSUER"
        else:
            state = TRUST_PROBLEMS.get(problem, "CHAIN_BROKEN")
        return {"state": state, "anchor": None}

    async def _timestamp(self, sig, stamp) -> tuple:
        """Whether an outside clock vouches for the signature, and from when."""
        if stamp is None:
            return "NONE", None
        if not (stamp.intact and stamp.valid):
            return "BROKEN", None
        if stamp.trust_problem_indic is None and stamp.validation_path is not None:
            revocation = await self._revocation(sig, stamp.signing_cert, others=list(stamp.validation_path)[:-1])
            if revocation["state"] != "REVOKED":
                return "TRUSTED", stamp.timestamp
        return "NOT_TRUSTED", stamp.timestamp

    async def signature(self, sig) -> dict:
        now = self._context(sig, "none")
        timing = await collect_timing_info(sig.signer_info, now, raw_digest=sig.compute_digest)
        stamp, stamped_at = await self._timestamp(sig, timing.get("timestamp_validity"))
        # With an outside clock the certificate is judged at that moment, otherwise today.
        moment = stamped_at if stamp == "TRUSTED" else None
        status = await async_validate_pdf_signature(
            sig, self._context(sig, "none", moment), now, key_usage_settings=MAY_SIGN)
        return await self._answers(sig, status, moment, {
            "claimed": when(status.signer_reported_dt), "timestamp": stamp, "timestampAt": when(stamped_at)})

    async def timestamp(self, sig) -> dict:
        status = await async_validate_pdf_timestamp(sig, self._context(sig, "none"))
        stamp, stamped_at = await self._timestamp(sig, status)
        return await self._answers(sig, status, None, {
            "claimed": None, "timestamp": stamp, "timestampAt": when(stamped_at)})

    async def _answers(self, sig, status, moment, time) -> dict:
        cert = sig.signer_cert
        trust = self._trust(cert, status)
        revocation = {"state": "NOT_CHECKED", "revokedAt": None}
        if trust["state"] == "TRUSTED":
            revocation = await self._revocation(sig, cert, moment)
            if moment and revocation["state"] == "NOT_REVOKED":
                today = await self._revocation(sig, cert)
                if today["state"] == "REVOKED":
                    revocation = today | {"state": "REVOKED_LATER"}
        return {
            "coverage": self._coverage(sig), "bytes": self._bytes(sig, status), "trust": trust,
            "revocation": revocation, "changes": self._changes(sig), "time": time, "signer": signer_of(cert)}

    def one(self, name, value, field) -> dict:
        kind = str(value.get("/SubFilter", ""))
        is_timestamp = kind == TIMESTAMP_KIND or value.get("/Type") == "/DocTimeStamp"
        base = {"field": shown(name), "kind": "TIMESTAMP" if is_timestamp else "SIGNATURE"}
        unknown = {
            "coverage": None, "bytes": "NOT_CHECKED", "trust": {"state": "NOT_CHECKED", "anchor": None},
            "revocation": {"state": "NOT_CHECKED", "revokedAt": None},
            "changes": {"state": "NOT_DETERMINED", "kind": None}, "time": None, "signer": None}
        # pyHanko leaves these out of its own list, which would make the file look unsigned.
        if kind not in SIGNATURE_KINDS + (TIMESTAMP_KIND,) or self.reader.xrefs.hybrid_xrefs_present:
            return base | {"problem": "UNSUPPORTED"} | unknown
        try:
            sig = EmbeddedPdfSignature(self.reader, field, name)
            check = self.timestamp if is_timestamp else self.signature
            return base | {"problem": None} | asyncio.run(check(sig))
        except (MemoryError, RecursionError, PdfDecodeLimitError):
            raise
        except UnsupportedAlgorithm:
            return base | {"problem": "UNSUPPORTED"} | unknown
        except Exception:
            return base | {"problem": "UNREADABLE"} | unknown


def read_fields(stream, strict: bool) -> tuple:
    reader = PdfFileReader(stream, strict=strict)
    # A file that only limits printing opens with an empty password; one that needs a password is not guessed at.
    if reader.encrypted and reader.decrypt("").status == AuthStatus.FAILED:
        raise Refused("PASSWORD")
    reader.root["/Pages"]["/Kids"]
    return reader, list(enumerate_sig_fields(reader, filled_status=True))


def check_file(path: str, trust: TrustData, most: int) -> dict:
    with open(path, "rb") as stream:
        data = stream.read()
        marks = data.count(SIGNATURE_BYTES)
        # A signed file has to follow the format exactly: readers that repair mistakes can each show another page.
        # Many scanners write small mistakes, so a file without any signature bytes is read past them.
        try:
            reader, fields = read_fields(stream, strict=True)
        except PdfDecodeLimitError:
            raise
        except PdfReadError:
            if marks:
                raise
            reader, fields = read_fields(stream, strict=False)
        if len(fields) > most:
            raise Refused("TOO_MANY")
        check = FileCheck(reader, len(data), trust)
        found = [check.one(name, value.get_object(), field) for name, value, field in fields]
    return {
        "tool": "pyHanko",
        "toolVersion": f"{pyhanko_version} (certvalidator {certvalidator_version})",
        "sha256": hashlib.sha256(data).hexdigest(),
        "trustData": {
            "certificates": len(trust.roots), "revocationLists": len(trust.crls), "sha256": trust.sha256},
        # Signature bytes that no field leads to, for example because a later update removed the field.
        "looseSignatureData": marks > len(fields),
        "signatures": found,
    }


def main() -> None:
    logging.disable(logging.CRITICAL)
    path, folder, most = sys.argv[1], sys.argv[2], int(sys.argv[3])
    try:
        lock_down()
        answer = check_file(path, TrustData(folder), most)
    except Refused as error:
        answer = {"error": str(error)}
    except (MemoryError, RecursionError, PdfDecodeLimitError):
        answer = {"error": "LIMIT"}
    except Exception as error:
        # The message can quote the document, so only the kind of failure leaves this process.
        answer = {"error": "DAMAGED", "kind": type(error).__name__}
    json.dump(answer, sys.stdout)


if __name__ == "__main__":
    main()
