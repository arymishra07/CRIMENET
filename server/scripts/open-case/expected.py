"""
Writes down what is true in the acted case, read straight from the devices and before CrimeNet is asked anything.

    python expected.py <folder made by unpack.py> <expected.json>          (needs Pillow, for the times and places in pictures)

The examiners' reports that were published with the case are locked. The publisher gives the password to teachers at
accredited schools only, so nothing here comes from them, and every entry names the file, table and rows it rests on instead. What
two devices say independently of each other is marked `devices: 2`. The queries are written apart from those of hand_over.py.
"""
import datetime
import hashlib
import json
import pathlib
import sqlite3
import sys

from PIL import Image

UTC = datetime.timezone.utc
CARRY, TRACY = "+12027252124", "+17033409661"


def us(number):
    """All numbers of this case are in the USA. A short code stays as it is."""
    digits = "".join(c for c in number or "" if c.isdigit())
    return f"+1{digits[-10:]}" if len(digits) == 10 or (len(digits) == 11 and digits[0] == "1") else digits


def ask(path, query):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        return db.execute(query).fetchall()
    finally:
        db.close()


def at(seconds):
    return datetime.datetime.fromtimestamp(seconds, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def read(devices):
    """Every call and message as (phone, row, kind, from, to, second, length, text)."""
    found = []
    for i, n, ms, s, k in ask(devices / "carry/contacts.db", "select _id, number, date, duration, type from calls"):
        found.append(("carry", i, "call", *((CARRY, us(n)) if k == 2 else (us(n), CARRY)), ms // 1000, s, None))
    for i, n, ms, k, text in ask(devices / "carry/messages.db", "select _id, address, date, type, body from sms"):
        found.append(("carry", i, "message", *((CARRY, us(n)) if k == 2 else (us(n), CARRY)), ms // 1000, None, text))
    for i, n, s, length, flags in ask(devices / "tracy/calls.db", "select ROWID, address, date, duration, flags from call"):
        found.append(("tracy", i, "call", *((TRACY, us(n)) if flags & 1 else (us(n), TRACY)), s, length, None))
    for i, n, s, flags, text in ask(devices / "tracy/messages.db", "select ROWID, address, date, flags, text from message where address is not null"):
        found.append(("tracy", i, "message", *((TRACY, us(n)) if flags & 1 else (us(n), TRACY)), s, None, text))
    return found


def between(records, a, b, kind, phone=None):
    return [r for r in records if r[2] == kind and {r[3], r[4]} == {a, b} and phone in (None, r[0])]


def picture(path):
    seen = Image.open(path).getexif()
    inner, place = seen.get_ifd(0x8769), seen.get_ifd(0x8825)

    def degrees(key, back):
        value = place.get(key)
        return None if not value else round((-1 if place.get(key - 1) == back else 1) * sum(float(v) / 60 ** i for i, v in enumerate(value)), 5)
    return {"file": path.name, "camera": seen.get(272), "taken": inner.get(36867), "lat": degrees(2, "S"), "lng": degrees(4, "W")}


def main(devices, out):
    facts = []

    def fact(name, value, source, count=1, note=None):
        facts.append({"id": name, "value": value, "source": source, "devices": count, **({"note": note} if note else {})})

    records = read(devices)
    where = {"carry": "carry-phone: contacts2.db table calls, mmssms.db table sms", "tracy": "tracy-phone: call_history.db table call, sms.db table message"}
    for phone in ("carry", "tracy"):
        for kind in ("call", "message"):
            fact(f"{phone}-phone-{kind}s", sum(1 for r in records if r[0] == phone and r[2] == kind), where[phone])

    names = {"carry": CARRY, "tracy": TRACY}
    for owner, table, query in (("carry", "contacts2.db", "select r.display_name, d.data1 from data d join raw_contacts r on r._id = d.raw_contact_id join mimetypes m on m._id = d.mimetype_id where m.mimetype like '%phone_v2'"),
                                ("tracy", "AddressBook.sqlitedb", "select p.First, v.value from ABPerson p join ABMultiValue v on v.record_id = p.ROWID where v.property = 3 and p.First is not null")):
        for name, number in ask(devices / owner / "contacts.db", query):
            assert names.setdefault(name.lower(), us(number)) == us(number)
    fact("whose-number", names, "contacts2.db and AddressBook.sqlitedb: the names saved for the numbers", 2)

    pat, terry = names["pat"], names["terry"]
    alex = next(r[3] for r in records if r[0] == "carry" and "alex.jfam11@gmail.com" in (r[7] or ""))
    fact("calls-carry-tracy", len(between(records, CARRY, TRACY, "call")), "both call lists: no row with the other's number", 2, "They never telephoned. They only wrote.")

    mine, hers = between(records, CARRY, TRACY, "message", "carry"), between(records, CARRY, TRACY, "message", "tracy")
    pairs = [(a, next(b for b in hers if b[7][:12] == a[7][:12])) for a in mine]
    assert len(pairs) == len(mine) == len(hers) == len({b[1] for _, b in pairs})
    fact("messages-carry-tracy", len(pairs), f"sms rows {[a[1] for a, _ in pairs]} are the same messages as message rows {[b[1] for _, b in pairs]}", 2, "Each stands in both phones. Counting both gives twice as many.")
    fact("days-carry-tracy", sorted({at(b[5])[:10] for _, b in pairs}), "tracy-phone, sms.db", 2, "The days of Tracy's phone. The mail server and the tablet agree with them, see carry-clock.")
    fact("carry-clock", {"secondsBehind": [b[5] - a[5] for a, b in pairs], "days": 1},
         "the same seven messages in both phones; mail server time of 2012-07-05 18:00 UTC (\"Text me\") and 2012-07-06 17:55 UTC (\"thanks for lunch\"); tablet pictures of 2012-07-11 13:00 UTC", 3,
         "Carry's phone was one day behind until at least the last of them. Its first message is even stored after the answer to it.")

    for name, other in (("pat", pat), ("terry", terry)):
        fact(f"messages-tracy-{name}", len(between(records, TRACY, other, "message")), where["tracy"])
        fact(f"calls-tracy-{name}", [{"at": at(r[5]), "seconds": r[6], "from": r[3]} for r in between(records, TRACY, other, "call")], where["tracy"])
    fact("messages-carry-alex", len(between(records, CARRY, alex, "message")), where["carry"], note="The first one is signed alex.jfam11@gmail.com. The number belongs to a mail gateway and nobody saved it.")
    fact("calls-carry-pat", [{"at": at(r[5]), "seconds": r[6], "from": r[3]} for r in between(records, CARRY, pat, "call")], where["carry"])
    ends = {phone: {n for r in records if r[0] == phone for n in r[3:5]} - {CARRY, TRACY} for phone in ("carry", "tracy")}
    fact("numbers-in-both-phones", sorted(ends["carry"] & ends["tracy"]), "both phones, without the two owners", 2)
    fact("numbers-in-the-case", sorted({n for r in records for n in r[3:5]}), "both phones; two of them are not whole numbers and three are short codes")
    fact("records", [{"phone": p, "row": i, "kind": k, "from": a, "to": b, "at": at(s), "seconds": length} for p, i, k, a, b, s, length, _ in records], "every row, times as stored")

    for device, folder in (("carry-phone", "carry"), ("tracy-phone", "tracy"), ("carry-tablet", "tablet")):
        seen = [picture(p) for p in sorted((devices / folder / "pictures").iterdir())]
        fact(f"pictures-{device}", {"count": len(seen), "cameras": sorted({s["camera"] for s in seen if s["camera"]}), "withTime": sum(1 for s in seen if s["taken"]),
                                    "withPlace": sum(1 for s in seen if s["lat"]), "days": sorted({s["taken"][:10].replace(":", "-") for s in seen if s["taken"]}), "pictures": seen},
             f"{folder}/pictures, the EXIF of each file", note="Local time of the device, no zone in the file.")
    fact("security-cameras", ["IMG_20120711_090114.jpg", "IMG_20120711_090118.jpg", "IMG_20120711_090127.jpg", "IMG_20120711_090130.jpg", "IMG_20120711_090138.jpg", "IMG_20120711_090141.jpg", "IMG_20120711_090144.jpg"],
         "tablet/pictures, looked at by eye", note="Taken on the tablet a few minutes after Tracy wrote that she takes the tablet in.")

    def sha(path):
        return hashlib.sha256(path.read_bytes()).hexdigest()
    downloads = devices / "tablet/downloads"
    fact("video", {"files": sorted(p.name for p in downloads.glob("*.mp4")), "different": len({sha(p) for p in downloads.glob("*.mp4")}), "seconds": 178, "sound": True, "clock": "2012-06-19T05:10:53Z"},
         "tablet/downloads; length and clock from ffprobe", note="One video, stored four times. A link to it stands in the mail of 2012-07-05.")
    fact("guard-schedule", {"file": "securedownload.pdf", "different": len({sha(p) for p in downloads.glob("securedownload*.pdf")}), "attachment": ask(devices / "carry/mail.db", "select fileName, size from Attachment")[0]},
         "tablet/downloads; mail row 25 of EmailProvider.db, from Tracy, 2012-07-11 19:07 UTC", 2, "The size in the mail is that of the packed form: 64,529 bytes in base64 are 88,304.")
    fact("needs", {"file": "needs.txt", "really": "application/pdf"}, "tracy/mail 9F0508B8, first bytes %PDF; message row 23 of sms.db asks for it to be changed to pdf", 1)

    out.write_text(json.dumps({"case": "2012 National Gallery DC, an acted case", "facts": facts}, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    for f in facts:
        text = json.dumps(f["value"], ensure_ascii=False)
        print(f["id"], "=", text if len(text) < 260 else text[:260] + " ...")


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
