# One complete open case

Loaded by `bash scripts/dev-up.sh --samples` as case **NGDC-2012**, through the same screens' endpoints an officer uses.

**It is an acted case, not a real one.** "2012 National Gallery DC" was played by volunteers in Washington in 2012 for forensic training:
some plan to steal stamps from a gallery, others to damage its pictures. It was published by
[Digital Corpora](https://digitalcorpora.org/corpora/scenarios/national-gallery-dc-2012-attack/), whose
[terms](https://digitalcorpora.org/terms/) put its own scenario data under CC0. The people in it are roles.
The telephone numbers and mail addresses are of 2012 and may belong to somebody else today: **do not call them, do not write to them, and do
not sign in anywhere with what stands in these files.**

| Files | What they are |
|---|---|
| 4 tables `*-calls.csv`, `*-messages.csv` | Calls and messages of both phones, times as stored in the phone, with their zone |
| 2 tables `*-contacts.csv`, 2 reports `*-phone-report.pdf` | What each phone had saved |
| 3 PDF of mails | The mailboxes on both phones |
| `securedownload.pdf`, `needs.pdf` | The guards' duty times and a shopping list, both sent with a mail |
| 14 photos, 1 video | Taken with both phones and the tablet |

The tables, reports and PDF of mails were made by us from the databases and mailboxes on the published devices
(`server/scripts/open-case/`, the last step is `sample.py`). Everything else is as published, with these differences: the names say which
device a file came from; `needs.pdf` is called `needs.txt` there although it is a PDF; the video is a smaller copy without its sound.
Not here: mails and messages of firms, news services and people without a role; the mails of a key logger, because they show a password;
a song and the gallery's printed map, whose rights are not clear; the other 121 photos. The solutions of the exercise are kept for teachers
and are not used. `SHA256SUMS` holds the fingerprint of every file.

## What there is to find

Open each of these in the application and see whether you come to the same:

- **Who wrote to whom.** Carry (+12027252124) and Tracy (+17033409661) never telephoned. They wrote seven messages to each other. Each of
  the seven stands in both phones, so the case counts 14.
- **A number in both phones.** Pat (+15713083236), Tracy's contact, also rang Carry once, for 15 seconds, on 12 June 2012 by the clock of Carry's phone.
- **A clock that is wrong.** Carry's phone was about one day behind: the same message stands there 18 to 24 hours earlier than in Tracy's.
  By Tracy's phone the two wrote on 5, 6, 11 and 12 July. The application does not correct this.
- **Two rows that are refused.** The callers `172763534` and `72763534` in Carry's calls are not whole numbers. One more row in Tracy's
  messages has no receiver, because the message was not sent.
- **What the papers are.** `securedownload.pdf` holds duty times of guards, `needs.pdf` a list of things for a break-in.
- **When the photos were taken.** 13 of the 14 hold their own time; in the third of Carry's phone that part is damaged. Those of the tablet
  from 11 July begin at 09:01 by its clock.

What you will also see: the two tables of contacts wait under "Waiting to be imported", because contacts cannot be imported yet; and the
case names no people unless the name service runs (`bash scripts/dev-up.sh --samples --names`).

These are facts from the phones' own databases, not a verdict on anybody.
