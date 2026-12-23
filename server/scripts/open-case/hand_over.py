"""
Makes what a forensic unit would hand to the investigating officer from the unpacked devices: tables of calls, messages
and contacts, a printed report for each phone, the mail as PDF or text, and the original pictures, video and papers.

    python -I hand_over.py <folder made by unpack.py> <new folder>

Nothing is corrected. Numbers are written as the phone wrote them. Both phones store times as seconds since 1970 in UTC, so
the tables give that time with its zone beside it. Where a clock was wrong, the wrong time is given: it is what the phone says.
"""
import csv
import datetime
import email
import email.policy
import html
import pathlib
import re
import shutil
import sqlite3
import sys
import zlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from plain_pdf import write_pdf  # noqa: E402

# Carry's number is in the phone's first message from its operator and in its own contact card. Tracy's phone does not
# name its number in these databases; it is the one saved for her in Carry's phone and the one that wrote to Carry.
OWN = {"carry": "+12027252124", "tracy": "+17033409661"}
CALLS = ["Calling Number", "Called Number", "Date", "Time", "Time Zone", "Duration", "Type", "Direction", "Name", "Row"]
MESSAGES = ["Calling Number", "Called Number", "Date", "Time", "Time Zone", "Type", "Direction", "Text", "Row"]


def rows(path, query, *values):
    with sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True) as db:
        return db.execute(query, values).fetchall()


def when(seconds):
    at = datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc)
    return at.strftime("%Y-%m-%d"), at.strftime("%H:%M:%S"), "UTC+00:00"


def table(path, head, lines):
    with open(path, "w", newline="", encoding="utf-8") as out:
        csv.writer(out).writerows([head, *lines])


def sides(owner, other, incoming):
    return (other or "", OWN[owner]) if incoming else (OWN[owner], other or "")


def phone_calls(devices, owner):
    if owner == "carry":
        found = rows(devices / "carry/contacts.db", "select _id, number, date / 1000, duration, type, name from calls order by _id")
        kinds = {1: "Incoming", 2: "Outgoing", 3: "Missed"}
        return [[*sides(owner, n, k != 2), *when(at), s, "Voice", kinds[k], name or "", i] for i, n, at, s, k, name in found]
    found = rows(devices / "tracy/calls.db", "select ROWID, address, date, duration, flags from call order by ROWID")
    return [[*sides(owner, n, not f & 1), *when(at), s, "Voice", "Outgoing" if f & 1 else "Incoming", "", i] for i, n, at, s, f in found]


def phone_messages(devices, owner):
    if owner == "carry":
        found = rows(devices / "carry/messages.db", "select _id, address, date / 1000, type, body from sms order by _id")
        return [[*sides(owner, n, k == 1), *when(at), "SMS", "Incoming" if k == 1 else "Outgoing", text or "", i] for i, n, at, k, text in found]
    found = rows(devices / "tracy/messages.db", "select ROWID, address, date, flags, text from message order by ROWID")
    # The lowest bit marks what the phone sent; 33 is a message that could not be sent.
    return [[*sides(owner, n, not f & 1), *when(at), "SMS", "Not sent" if f & 32 else "Outgoing" if f & 1 else "Incoming", text or "", i]
            for i, n, at, f, text in found]


def phone_contacts(devices, owner):
    if owner == "carry":
        return rows(devices / "carry/contacts.db", """select coalesce(r.display_name, ''), case m.mimetype when 'vnd.android.cursor.item/phone_v2'
            then 'Phone' else 'E-mail' end, d.data1 from data d join raw_contacts r on r._id = d.raw_contact_id join mimetypes m on m._id = d.mimetype_id
            where m.mimetype in ('vnd.android.cursor.item/phone_v2', 'vnd.android.cursor.item/email_v2') order by d._id""")
    return rows(devices / "tracy/contacts.db", """select trim(coalesce(p.First, '') || ' ' || coalesce(p.Last, '')),
        case v.property when 3 then 'Phone' else 'E-mail' end, v.value from ABPerson p join ABMultiValue v on v.record_id = p.ROWID
        where v.property in (3, 4) order by v.UID""")


def phone_report(out, owner, model, calls, messages, contacts):
    lines = [f"Telephone of {owner.capitalize()}: {model}", f"Number: {OWN[owner]}", "Times: as stored in the phone, UTC+00:00. The clock of the phone was not checked.", "",
             f"CONTACTS ({len(contacts)})", *(f"{name}   {kind}: {value}" for name, kind, value in contacts), "", f"CALLS ({len(calls)})"]
    lines += [f"{c[2]} {c[3]}  {c[7]:9} from {c[0]} to {c[1]}  {c[5]} seconds" for c in calls]
    lines += ["", f"MESSAGES ({len(messages)})"]
    for m in messages:
        lines += [f"{m[2]} {m[3]}  {m[6]:9} from {m[0]} to {m[1]}", "    " + " ".join(m[7].split()), ""]
    write_pdf(out / f"{owner}-phone-report.pdf", f"Report on the telephone of {owner.capitalize()}", lines)


def plain(text):
    text = re.sub(r"(?is)<(script|style|head)\b.*?</\1>", " ", text or "")
    text = html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"(?i)<br\s*/?>|</p>|</div>|</tr>", "\n", text)))
    return [line for line in (" ".join(part.split()) for part in text.splitlines()) if line]


def mail_lines(at, sender, to, subject, body, files):
    day, time, zone = when(at)
    return [f"Date: {day} {time} {zone}", f"From: {sender}", f"To: {to}", f"Subject: {subject or ''}", *(f"Attachment: {name}" for name in files), "", *body, "", "-" * 60]


def mailboxes(devices, out, wanted=lambda sender: True):
    """`wanted` says of a sender whether the mail is written out; sample.py leaves some out."""
    gmail = []
    for sent, sender, to, subject, body, packed, joined in rows(devices / "carry/gmail.db", """select dateSentMs / 1000, fromAddress, toAddresses, subject,
            body, bodyCompressed, joinedAttachmentInfos from messages order by dateSentMs"""):
        if not wanted(sender):
            continue
        files = [part.split("|")[1] for part in (joined or "").split("\n") if part.count("|") > 1]
        gmail += mail_lines(sent, sender, to, subject, plain(body or zlib.decompress(packed or zlib.compress(b"")).decode("utf-8", "replace")), files)
    write_pdf(out / "carry-phone-gmail.pdf", "Mail of cat2welve@gmail.com on the telephone of Carry", gmail)

    texts = {key: text or page for key, text, page in rows(devices / "carry/mail-text.db", "select messageKey, textContent, htmlContent from Body")}
    files = {}
    for key, name in rows(devices / "carry/mail.db", "select messageKey, fileName from Attachment"):
        files.setdefault(key, []).append(name)
    yahoo = []
    for key, sent, sender, to, subject in rows(devices / "carry/mail.db", "select _id, timeStamp / 1000, fromList, toList, subject from Message order by timeStamp"):
        if not wanted(sender):
            continue
        yahoo += mail_lines(sent, sender.replace("\x02", " "), to.replace("\x02", " "), subject, plain(texts.get(key)), files.get(key, []))
    write_pdf(out / "carry-phone-yahoo.pdf", "Mail of carrysum2012@yahoo.com on the telephone of Carry", yahoo)

    hotmail = []
    for path in (devices / "tracy/mail").iterdir():
        mail = email.message_from_bytes(path.read_bytes(), policy=email.policy.default)
        if not wanted(mail["from"]):
            continue
        body = mail.get_body(("plain", "html"))
        parts = [part for part in mail.walk() if part.get_filename()]
        hotmail.append((mail["date"].datetime.timestamp(), mail_lines(mail["date"].datetime.timestamp(), mail["from"], mail["to"], mail["subject"],
                        plain(body.get_content()) if body else [], [part.get_filename() for part in parts])))
        for part in parts:
            if part.get_filename() in ("needs.txt", "Crazydave1.mp3"):  # The others are packed archives and spam.
                (out / part.get_filename()).write_bytes(part.get_payload(decode=True))
    write_pdf(out / "tracy-phone-hotmail.pdf", "Mail of coralbluetwo@hotmail.com on the telephone of Tracy", [line for _, lines in sorted(hotmail) for line in lines])

    for path in sorted((devices / "keylogger").iterdir()):
        mail = email.message_from_bytes(path.read_bytes(), policy=email.policy.default)
        head = [f"{name}: {mail[name]}" for name in ("From", "To", "Date", "Subject")]
        (out / f"keylogger-{path.stem.removeprefix('logfile-')}.txt").write_text("\n".join([*head, "", mail.get_content()]), encoding="utf-8", newline="\n")


def main(devices, out):
    out.mkdir()
    for owner, model in (("carry", "Samsung Nexus S, Android"), ("tracy", "Apple iPhone 3G, iOS 4.2.1")):
        calls, messages, contacts = phone_calls(devices, owner), phone_messages(devices, owner), phone_contacts(devices, owner)
        table(out / f"{owner}-phone-calls.csv", CALLS, calls)
        table(out / f"{owner}-phone-messages.csv", MESSAGES, messages)
        table(out / f"{owner}-phone-contacts.csv", ["Name", "Kind", "Value"], contacts)
        phone_report(out, owner, model, calls, messages, contacts)
        shutil.copytree(devices / owner / "pictures", out / f"pictures-{owner}-phone")
    mailboxes(devices, out)
    shutil.copytree(devices / "tablet/pictures", out / "pictures-carry-tablet")
    for name in ("funny video.mp4", "map_english.pdf", "securedownload.pdf"):
        shutil.copy(devices / "tablet/downloads" / name, out / name)
    for path in sorted(out.iterdir()):
        print(path.name, f"{sum(1 for _ in path.iterdir())} files" if path.is_dir() else f"{path.stat().st_size} bytes")


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
