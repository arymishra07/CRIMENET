"""
Takes the parts an examiner needs out of the published archives of "2012 National Gallery DC", an acted case
(https://digitalcorpora.org/corpora/scenarios/, CC0). Nothing from the archives is run.

    python -I unpack.py <folder with the archives> <new folder>

Needs from corpora/scenarios/2012-ngdc/: carry-phone/carry-phone-2012-07-15-final.zip (may be named carry-phone-final.zip),
extra/carry-phone-ftk/carry-phone-logical-2012-07-15-0618.zip, tracy-phone/tracy-phone-2012-07-15-final.tar,
carry-tablet/carry-tablet-2012-07-16-final.tar, email.zip. About 1.9 GB.
The disk image inside the first one is 15.9 GB, nearly all of it empty. It is read as a stream and only the written parts
of its "userdata" partition are kept, in memory (about 170 MB).
"""
import pathlib
import struct
import sys
import tarfile
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from ext4 import Ext4  # noqa: E402

PIECE = 1 << 16
CARRY = {
    "/data/com.android.providers.telephony/databases/mmssms.db": "messages.db",
    "/data/com.android.providers.contacts/databases/contacts2.db": "contacts.db",
    "/data/com.android.providers.media/databases/external.db": "media.db",
    "/data/com.google.android.gm/databases/mailstore.cat2welve@gmail.com.db": "gmail.db",
    "/data/com.google.android.email/databases/EmailProvider.db": "mail.db",
    "/data/com.google.android.email/databases/EmailProviderBody.db": "mail-text.db",
}
TRACY = {
    "/private/var/mobile/Library/SMS/sms.db": "messages.db",
    "/private/var/wireless/Library/CallHistory/call_history.db": "calls.db",
    "/private/var/mobile/Library/AddressBook/AddressBook.sqlitedb": "contacts.db",
}


def partition(archive, wanted):
    """Reads one GPT partition of the zipped image, front to back, and returns read_at(place, length)."""
    name = next(n for n in archive.namelist() if n.endswith("blk0_mmcblk0.bin"))
    kept, empty = {}, bytes(PIECE)
    with archive.open(name) as image:
        head = image.read(PIECE)
        entries = (head[1024 + 128 * i:1152 + 128 * i] for i in range(16))
        start, end = next(struct.unpack_from("<QQ", e, 32) for e in entries if e[56:128].decode("utf-16-le").rstrip("\0") == wanted)
        start, end, at = start * 512, (end + 1) * 512, len(head)
        rest = start - at
        while rest:
            rest -= len(image.read(min(PIECE, rest)))
        for index in range((end - start) // PIECE):
            piece = image.read(PIECE)
            if piece != empty:
                kept[index] = piece

    def read_at(place, length):
        found = bytearray()
        while len(found) < length:
            index, inside = divmod(place + len(found), PIECE)
            found += kept.get(index, empty)[inside:inside + length - len(found)]
        return bytes(found)
    return read_at


def put(folder, name, data):
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)


def carry(given, out):
    whole = next(p for p in (given / "carry-phone-2012-07-15-final.zip", given / "carry-phone-final.zip") if p.exists())
    with zipfile.ZipFile(whole) as archive:
        phone = Ext4(partition(archive, "userdata"))
    for path, inode in phone.walk():
        if path in CARRY:
            put(out / "carry", CARRY[path], phone.read(inode))
    with zipfile.ZipFile(given / "carry-phone-logical-2012-07-15-0618.zip") as card:
        for name in card.namelist():
            if "/DCIM/Camera/" in name and name.endswith(".jpg"):
                put(out / "carry" / "pictures", pathlib.PurePosixPath(name).name, card.read(name))


def files_of(path):
    """(name, reader) of every ordinary file. The published copy of the tablet breaks off in its last, unrelated file."""
    with tarfile.open(path) as copy:
        members = iter(copy)
        while True:
            try:
                member = next(members, None)
            except tarfile.ReadError:
                print(f"{path.name} ends early; everything before that was read")
                return
            if member is None:
                return
            if member.isfile():
                yield "/" + member.name.lstrip("./"), copy.extractfile(member).read


def tracy(given, out):
    for path, read in files_of(given / "tracy-phone-2012-07-15-final.tar"):
        name = pathlib.PurePosixPath(path).name
        if path in TRACY:
            put(out / "tracy", TRACY[path], read())
        elif path.startswith("/private/var/mobile/Media/DCIM/") and name.endswith(".JPG"):
            put(out / "tracy" / "pictures", name, read())
        elif "/Library/Mail/POP-" in path and "/INBOX.mbox/" in path and name.endswith(".emlx"):
            put(out / "tracy" / "mail", name, read())


def tablet(given, out):
    for path, read in files_of(given / "carry-tablet-2012-07-16-final.tar"):
        name = pathlib.PurePosixPath(path).name
        if path.startswith("/mnt/sdcard/DCIM/Camera/"):
            put(out / "tablet" / "pictures", name, read())
        elif path.startswith("/mnt/sdcard/Download/") and name.endswith((".pdf", ".mp4")):
            put(out / "tablet" / "downloads", name, read())


def keylogger(given, out):
    with zipfile.ZipFile(given / "email.zip") as mails:
        for name in mails.namelist():
            if name.endswith(".eml"):
                put(out / "keylogger", pathlib.PurePosixPath(name).name, mails.read(name))


if __name__ == "__main__":
    source, target = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
    target.mkdir()
    for step in (carry, tracy, tablet, keylogger):
        step(source, target)
    for part in sorted(p for p in target.rglob("*") if p.is_dir()):
        print(part.relative_to(target).as_posix(), sum(1 for p in part.iterdir() if p.is_file()), "files")
