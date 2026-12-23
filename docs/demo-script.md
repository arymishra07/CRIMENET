# A walk through one case

About ten minutes, on one computer, without any key. Everything here was seen working on 23 December 2026 with the published case
`NGDC-2012`, an acted case from a forensic course ([what it is](../server/scripts/dev/open-case/README.md)). Say so at the beginning.

**Before:** `bash scripts/dev-up.sh --samples`, open <http://localhost:3000>, choose a sample account on the sign-in page: an inspector
for steps 1 to 7. Do it once alone the day before; the first start takes long.

| # | Open | Show | Say |
|---|---|---|---|
| 1 | Cases > `NGDC-2012` | The overview | "Two seized phones and a tablet. Nobody typed this in; it was read from 28 files." |
| 2 | Evidence | Any file: its fingerprints, its history, the steps of reading | "The original is never changed. If a step fails it says so; it does not look like 'nothing found'." |
| 3 | Evidence > *Waiting to be imported* | The two tables of contacts | "The program says what it cannot do yet." |
| 4 | Phone records | `+17033409661`, Tracy's number: 5 calls and 30 messages, and with whom | "Every row comes from the lists of the two phones. Rows it could not read were left out, not guessed." |
| 5 | Link chart | Twelve numbers, no names. Open the line with 8 messages | "Behind the line stand the files it came from and the time of every message." |
| 6 | A photo from the tablet | The time inside the picture beside the time it was handed in | "Two different times, and both are kept." |
| 7 | Any file > *Checks of this file* | "Stored file and its fingerprint" and "Fingerprint in the ledger" | "This shows that the file is still the one that was handed in. It does not show that its content is true." |
| 8 | Audit log, as auditor: *Check the audit log now*, then *Entries* | The chain, and the reads of the last minutes | "Everything I have just looked at is on record." |

The screen *Verify a file* takes a signed export package (.zip), not a single file.

For a paper trail from the FIR over a contradiction to a signed report, run `bash scripts/demo-review.sh`: it does the whole way with
invented papers in the terminal and compares every result with what is known.

## What not to say

- Not "no mistakes" or "no hallucination": questions in plain language are off without a model, and a cited answer can still be wrong.
- Not "accurate": there is no measurement on real papers. The benchmark uses invented ones.
- Not "blockchain": the ledger is a hash chain in one database run by the same operator.
- Not "court-ready", "certified" or "approved": nobody has certified or approved it.
- Not that it finds suspects. It puts records side by side; an officer decides.

## If something goes wrong

| What | Do |
|---|---|
| The page does not open | `docker compose ps`; then "If something does not work" in the [README](../README.md) |
| The case is not there or not complete | `bash scripts/dev-up.sh --samples` again; it adds what is missing |
| The case names no people | Expected without the name service: `bash scripts/dev-up.sh --samples --names` |
