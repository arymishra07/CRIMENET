"""
Makes the packet of the open case that stands in the repository (../dev/open-case/files) from the unpacked devices:

    python -I sample.py <folder made by unpack.py> <new folder>

It is a part of what hand_over.py makes. Left out: mails and messages of people and firms that have no role in the case,
the key-logger mails, because they show a password, and everything whose rights are not clear. The video is made smaller and without its sound:

    ffmpeg -i "funny video.mp4" -an -c:v libx264 -crf 30 -preset slow -pix_fmt yuv420p -movflags +faststart -map_metadata -1 carry-tablet-video.mp4
"""
import pathlib
import re
import shutil
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import hand_over as given  # noqa: E402

ROLES = re.compile(r"@m57\.biz|cat2welve|carrysum|tracysum|coralblue|patsum|sum\.twelve|just\.terry|jfam11|supershien|perhem|throne1966|bubbahotep", re.I)
# A news service, the telephone company and two advertisers.
SENDERS_WITHOUT_ROLE = {"75177", "1511", "+14152372775", "+12069100932"}
PICTURES = {
    "carry-phone": ["IMG_20120711_114711.jpg", "IMG_20120711_115558.jpg", "IMG_20120712_061024.jpg"],
    "carry-tablet": ["IMG_20120711_090103.jpg", "IMG_20120711_090114.jpg", "IMG_20120711_090127.jpg", "IMG_20120711_090138.jpg", "IMG_20120712_115401.jpg"],
    "tracy-phone": [f"IMG_{number}.JPG" for number in ("0048", "0049", "0054", "0058", "0060", "0063")],
}


def main(devices, out):
    out.mkdir()
    for owner, model in (("carry", "Samsung Nexus S, Android"), ("tracy", "Apple iPhone 3G, iOS 4.2.1")):
        calls, contacts = given.phone_calls(devices, owner), given.phone_contacts(devices, owner)
        messages = [line for line in given.phone_messages(devices, owner) if line[0] not in SENDERS_WITHOUT_ROLE]
        given.table(out / f"{owner}-phone-calls.csv", given.CALLS, calls)
        given.table(out / f"{owner}-phone-messages.csv", given.MESSAGES, messages)
        given.table(out / f"{owner}-phone-contacts.csv", ["Name", "Kind", "Value"], contacts)
        given.phone_report(out, owner, model, calls, messages, contacts)
    with tempfile.TemporaryDirectory() as folder:
        folder = pathlib.Path(folder)
        given.mailboxes(devices, folder, lambda sender: bool(ROLES.search(str(sender))))
        for path in folder.glob("*-phone-*mail.pdf"):
            shutil.copy(path, out)
        shutil.copy(folder / "carry-phone-yahoo.pdf", out)
        shutil.copy(folder / "needs.txt", out / "needs.pdf")
    shutil.copy(devices / "tablet/downloads/securedownload.pdf", out)
    for device, names in PICTURES.items():
        owner, what = device.split("-")
        for name in names:
            shutil.copy(devices / ("tablet" if what == "tablet" else owner) / "pictures" / name, out / f"{device}-{name.replace('.JPG', '.jpg')}")


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
