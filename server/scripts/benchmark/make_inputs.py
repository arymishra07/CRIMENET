"""Makes the invented files of the benchmark that need the document service's libraries, and the list of jobs that
read_inputs.py does with them. Runs in the service's image without a network, always from the current checkout: every
version that is measured reads the very same bytes.

    python make_inputs.py <folder>

The recipes here belong to families that the modules were built and tested with. The held-out ones are in held_out.py.
"""
import io
import json
import os
import shutil
import subprocess
import sys

sys.path.insert(0, "/app")

from PIL import Image, ImageFont

import held_out
import media_fixtures as fx
import signature_fixtures as sf
from made_fir import made_fir
from made_pdf import made_pdf
from pyhanko.sign.fields import MDPPerm

NOW, DAY = sf.NOW, sf.DAY

LETTER = [
    (50, 80, "Invoice R17 revision 2 issued to an invented supplier"),
    (50, 120, "Total amount payable 85,000.00 on 05/02/2025"),
    (50, 160, "Account 00912345678012 and mobile 9876501234"),
]
HINDI = [
    (50, 80, "FIR No. 0042 Year 2025"),
    (50, 120, "थाना नमूनापुर जिला काल्पनिकनगर"),
    (50, 160, "शिकायतकर्ता आशा देवी मोबाइल 9876501234"),
]


def changed(lines, old, new):
    return [(x, top, text.replace(old, new)) for x, top, text in lines]


class Bench:
    def __init__(self, folder: str):
        self.folder, self.jobs = folder, []
        os.makedirs(f"{folder}/inputs", exist_ok=True)

    def file(self, name: str, data: bytes) -> str:
        with open(f"{self.folder}/inputs/{name}", "wb") as out:
            out.write(data)
        return name

    def job(self, name: str, op: str, data: bytes, **more):
        self.jobs.append({"id": name, "op": op, "file": self.file(name, data), **more})

    def trust(self, name: str, **files: bytes) -> str:
        """A folder of approved certificates (`pem`) and revocation lists (`crl`) for some of the signature jobs."""
        os.makedirs(f"{self.folder}/trust/{name}", exist_ok=True)
        for ending, data in files.items():
            with open(f"{self.folder}/trust/{name}/issuer.{ending}", "wb") as out:
                out.write(data)
        return name


def unnamed_letters() -> bytes:
    """A page whose Hindi stands in a font that does not say which letters it draws, over a picture that shows them."""
    data = made_pdf({"picture": HINDI, "layer": HINDI})
    return data.replace(b" /ToUnicode 6 0 R", b" " * len(b" /ToUnicode 6 0 R"))


def locked(data: bytes, password: str) -> bytes:
    with open("/tmp/plain.pdf", "wb") as out:
        out.write(data)
    subprocess.run(["qpdf", "--encrypt", password, "bench-owner", "256", "--", "/tmp/plain.pdf", "/tmp/locked.pdf"], check=True)
    with open("/tmp/locked.pdf", "rb") as file:
        return file.read()


def texts(bench: Bench):
    letter = made_pdf({"picture": LETTER, "layer": LETTER})
    sentence = "Delivery of invented goods to an invented address, with nothing else written here"
    bench.job("text-same-layer", "analyze", letter)
    bench.job("text-other-layer", "analyze", made_pdf({"picture": LETTER, "layer": changed(LETTER, "85,000.00", "25,000.00")}))
    bench.job("text-blank-middle", "analyze", made_pdf({"printed": [(50, 80, sentence)]}, {}, {"printed": [(50, 80, sentence)]}))
    bench.job("text-scan", "analyze", made_pdf({"picture": LETTER}))
    bench.job("text-hindi-both", "analyze", made_pdf({"picture": HINDI, "layer": HINDI}))
    header = [(50, 40, "Office of an invented police station, printed by the computer, page 1 of 1")]
    bench.job("text-scan-under-header", "analyze", made_pdf({"printed": header, "picture": LETTER}))
    bench.job("text-blurred", "analyze", made_pdf({"picture": LETTER, "layer": LETTER, "blurred": (150, 100, 420, 128)}))
    bench.job("text-unnamed-letters", "analyze", unnamed_letters())
    bench.job("text-fir", "analyze", made_fir())
    bench.job("text-damaged", "analyze", letter[: len(letter) // 2])
    lock = locked(letter, "bench-user")
    bench.job("text-locked", "analyze", lock)
    bench.job("text-locked-opened", "analyze", lock, password="bench-user")
    turned = io.BytesIO()
    Image.new("1", (20_000, 20_000)).save(turned, "PNG")
    bench.job("text-huge-picture", "analyze", turned.getvalue(), type="image/png")
    bench.file("intake-plain.pdf", letter)
    bench.file("intake-damaged.pdf", letter[: len(letter) // 2] + b"\n")
    bench.file("intake-locked.pdf", lock)


def signatures(bench: Bench):
    issuer = sf.Issuer()
    pair = issuer.issue()
    signer = sf.signer_of(*pair, issuer.cert)
    trusted = bench.trust("trusted", pem=issuer.pem())
    plain = sf.plain_pdf()
    good = sf.sign(plain, signer)

    def add(name, data, trust=trusted):
        bench.job(f"sign-{name}", "signatures", data, trust=trust)

    add("none", plain)
    add("trusted", good)
    add("no-trust-data", good, bench.trust("empty"))
    add("unknown-issuer", good, bench.trust("other", pem=sf.Issuer("TEST ISSUER TWO - NOT REAL").pem()))
    double = sf.Issuer()
    add("same-name-other-key", sf.sign(plain, sf.signer_of(*double.issue(), double.cert)))
    old = sf.signer_of(*issuer.issue(start=NOW - 700 * DAY, end=NOW - 10 * DAY), issuer.cert)
    add("expired", sf.sign(plain, old))
    add("expired-timestamp", sf.sign(plain, old, timestamper=sf.clock(issuer, NOW - 30 * DAY)))
    add("expired-unknown-timestamp", sf.sign(plain, old, timestamper=sf.clock(sf.Issuer("TEST TIME ISSUER - NOT REAL"), NOW - 30 * DAY)))
    add("wrong-purpose", sf.sign(plain, sf.signer_of(*issuer.issue(signs=False), issuer.cert)))
    add("revocation-list", sf.sign(plain, signer, issuer=issuer, crls=[issuer.crl()]))
    add("revocation-out-of-date", good, bench.trust("old-list", pem=issuer.pem(), crl=issuer.crl(made=NOW - 60 * DAY, until=NOW - 30 * DAY)))
    revoked = bench.trust("revoked", pem=issuer.pem(), crl=issuer.crl(revoked=[pair[0]]))
    add("revoked", good, revoked)
    add("revoked-later", sf.sign(plain, signer, timestamper=sf.clock(issuer, NOW - 30 * DAY)), revoked)
    second = sf.signer_of(*issuer.issue(name="TEST SECOND SIGNER - NOT REAL"), issuer.cert)
    add("second-signature", sf.sign(good, second, field="Signature2"))
    form = sf.add_text_field(plain)
    add("field-filled", sf.fill_text_field(sf.sign(form, signer), "INR 25000"))
    add("field-filled-locked", sf.fill_text_field(sf.sign(form, signer, certify=True, docmdp_permissions=MDPPerm.NO_CHANGES), "INR 25000"))
    add("page-changed", sf.add_page_text(good, "Invoice R17: INR 25000"))
    add("byte-changed", good.replace(b"85000", b"25000"))
    add("part-of-file", sf.sign_only_a_part(plain, signer))
    add("old-method", sf.sign(plain, signer, md_algorithm="sha1"))
    add("no-field", good.replace(b"/AcroForm", b"/AcroGone"))
    add("damaged", good[: len(good) // 2])


def recordings(bench: Bench):
    scenes, uneven = [fx.scene(number) for number in range(6)], [40, 40, 400, 100, 1500, 33]
    video = fx.mp4(scenes, uneven)
    bench.job("media-uneven", "media", video, views=[{"at": 0.3}, {"pts": 480}, {"at": 60}])
    bench.job("media-with-sound", "media", fx.mp4(scenes, uneven, sound=fx.tone(1)))
    # 2026-11-02 14:33:21, as a camera set to its own local time would write it.
    bench.job("media-clock", "media", fx.mp4(scenes, uneven, created=3_876_474_801))
    bench.job("media-cut-off", "media", video[:20_000])
    bench.job("media-wav-cut", "media", fx.wav(3)[:20_000])
    bench.job("media-names-a-file", "media", fx.mp4(scenes, uneven, reference=fx.another_file("/etc/passwd")))
    bench.job("media-playlist", "media", b"#EXTM3U\nfile:///etc/passwd\n")
    seconds = [fx.scene(number, logo=True) for number in range(20, 32)]
    bench.job("media-search-in", "media", fx.mp4([scene for scene in seconds], [1000] * 12), frames=True)
    bench.job("media-search-in-cards", "media", fx.mp4([fx.title_card()] * 4, [1000] * 4), frames=True)
    bench.job("picture-of-frame", "frame-fingerprint", held_out.jpeg(seconds[7].resize((480, 360)), 40))
    bench.job("picture-other-scene", "frame-fingerprint", held_out.jpeg(fx.scene(40, logo=True), 85))
    bench.job("picture-title-card", "frame-fingerprint", held_out.jpeg(fx.title_card(), 85))
    bench.file("intake-video.mp4", fx.mp4([scene for scene in seconds[:6]], [1000] * 6, created=3_876_474_801))
    bench.file("intake-frame.jpg", held_out.jpeg(seconds[2].resize((480, 360)), 50))
    bench.file("intake-sound.wav", fx.wav(2))
    photo = fx.scene(3, size=(640, 480))
    bench.job("copy-photo", "fingerprint", held_out.jpeg(photo, 92), type="image/jpeg")
    bench.job("copy-photo-again", "fingerprint", held_out.jpeg(photo, 40), type="image/jpeg")
    bench.job("copy-photo-other", "fingerprint", held_out.jpeg(fx.scene(4, size=(640, 480)), 92), type="image/jpeg")
    bench.job("copy-blank", "fingerprint", held_out.jpeg(Image.new("RGB", (600, 800), "white"), 92), type="image/jpeg")


if __name__ == "__main__":
    bench = Bench(sys.argv[1])
    texts(bench)
    signatures(bench)
    recordings(bench)
    held_out.add_all(bench)
    # For the papers that are drawn outside this image with Hindi letters.
    shutil.copy(ImageFont.truetype("NotoSansDevanagari-Regular.ttf", 10).path, f"{bench.folder}/hindi.ttf")
    with open(f"{bench.folder}/jobs-image.json", "w", encoding="utf-8") as out:
        json.dump(bench.jobs, out)
    print(f"{len(bench.jobs)} files made in the image")
