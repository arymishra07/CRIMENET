# Handoff

What CrimeNet does today, how to run it, what has to be supplied, and what is not done or not verified. The state of every requirement:
[docs/fix/TRACEABILITY.md](docs/fix/TRACEABILITY.md). Work packages (M..): `docs/implementation`; the final
check with the list of gaps is [M19](docs/implementation/M19.md). Decisions (D-..): `docs/fix/DECISIONS.md`.

- **Demonstration: it runs.** On one computer, with made-up cases and one published case, from upload to the signed package.
- **Real cases: not cleared.** What stands under "What stops real use" has to be closed first. No agency has approved the program, nobody has
  reviewed it for law or for the admissibility of its output, and no security level is claimed.

Of the 1,580 rows of the specification 323 no longer apply. Of the other 1,257, 818 work and 439 do not or not fully; 332 of these are marked
"must". Most rows were judged by reading the code. That every module has a report that passed does not mean that every requirement is met.

Last run of everything, 23 December 2026, on Windows 11 with Docker: server 2,636 tests in both ways of running, web app 708 and its build,
ledger 32, documents 284, names 129, faces 16, all passed and none skipped; drift, licences and the restore drill passed; a start from an empty folder with
samples took 402 seconds with part of the images already there. Never tried: Linux, Mac, load, a test by outsiders.

## Run it

```bash
bash scripts/dev-up.sh --samples    # needs Docker only; with made-up cases and one published one
bash scripts/dev-up.sh --all        # also names, faces and the recorder, which a small start leaves out
docker compose up -d --wait         # start again later, with what was chosen last time
bash scripts/verify.sh              # the whole gate; its first lines say what has to be installed before
bash scripts/restore-drill.sh       # backup, loss and recovery of invented data
```

It needs Docker Engine 25 and at least 2500 MB of memory for Docker, better 4 GB, and the internet for the first start. Ports, settings and
services: [README.md](README.md). Sample sign-in is on, the second factor and the virus scanner are off: never put a real file into this
stack. Also on invented papers: `bash scripts/demo-review.sh` (an invoice from upload to report) and `bash scripts/benchmark.sh`.

## Keys and accounts to add

All go in `.env` (own installation of an agency: `.env.private`). None is needed for the demonstration. After filling any, run
`cd server && bun run check:keys`. It calls the language model, the embeddings, Pinecone and the OIDC address once. Of the Google client it
only sees the form, and it does not check `HF_TOKEN`, `CLAMAV_HOST` or the key of the second reader.

| Setting | Where to get it | What it turns on |
|---|---|---|
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL_FAST`, `LLM_MODEL_STRONG` | Any provider with an OpenAI-compatible API, or an own model server | Questions in plain language, answer checking, extraction by a language model |
| `EMBEDDING_API_KEY`, `EMBEDDING_BASE_URL`, `EMBEDDING_MODEL`, `EMBEDDING_DIM` | A provider with an embeddings endpoint. `EMBEDDING_MODEL=none` if there is none | Meaning search over case text |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_GOOGLE_WORKSPACE_DOMAIN` | Google Cloud console. Return address: `<web app>/api/auth/callback/google` | Google sign-in |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The agency's identity provider. Return address: `https://PUBLIC_HOST/api/auth/callback/oidc` | Sign-in without Google |
| `BOOTSTRAP_ADMIN_EMAIL` | The first administrator's address | An invitation, made when the stack is prepared |
| `CLAMAV_HOST` | A ClamAV server inside the network | Virus scan. Set `ALLOW_UNSCANNED_FILES=false` with it |
| `HF_TOKEN` | huggingface.co | Download of the model for Indian names, on the local stack only |
| Key and settings of the second reader, listed in `docs/implementation/M20.md` | The provider | Second reader for unclear fields of FIRs and bills, off by default; see "Outside services" |
| `TSA_URL` | A timestamping authority | Nothing yet, see "Evidence and documents" |

## What could not be tested

- Sign-in with Google or with a real identity provider, a real phone as authenticator, and a proxy with TLS in front. An invented provider and
  the sample accounts were used.
- A real ClamAV. All tests used stand-ins.
- A real language model beyond a few questions on fictional cases, embeddings from a real provider, and the quality of answers
  (`bun run eval:rag` exists and has not been used for a figure).
- Accuracy of face matching, and the model for Indian names (`ai4bharat/IndicNER`), which has never been loaded.
- Load on the whole stack, failure of one service while officers work, and an attack by independent testers.
- A second computer: the first start on one stopped for lack of memory; the script was corrected and not tried there again. macOS, Linux.
- Browsers other than Chrome, a screen reader, a real phone, dark mode. Many screens were seen by tests only.
- A recording of 10 GB (measured with 1 GB, partly with 10 GB), and a long PDF of 400 full pages (time only worked out).
- The migrations on a database with older real rows, a change of the service key on a running stack, and the CI workflow
  `.github/workflows/main.yml`, which has never run on GitHub.

What was measured, and on what. **None of these figures says how the program does on the papers of an agency.**

| What | Measured on | Result |
|---|---|---|
| Printed police reports | 20 published reports of one state's police, one form, good prints, set aside before | Number, station and date right in 20 of 20; sections left open in 12 |
| Police forms filled in by hand | 144 published photographs of one kind of English form, set aside before | 8 not recognised as police report; handwriting is not read, those fields stay open |
| One case from upload to export | One published acted case with phones of 2012 | 79 checks right, 2 wrong, 17 not found. The repairs were made on this same case (before: 18, 67, 23) |
| Evidence checks | 162 named cases, invented | 152 exact, 5 open, 5 wrong; none of 24 confirmed that should not be |
| Papers of a kind never met | 50 invented papers of 8 kinds | Total read in 1, left open in 49, wrong in none: officers compare such papers by eye |
| Other spellings of a protected name | Two lists of invented names, set aside before | 5 to 8 of 100 missed in the redacted copy |

## Before real use

### What stops real use

1. **Nobody can mark a person as protected.** Names are masked on screen and in case packages only for a person who carries that mark, and no
   screen, API or import sets it. Until that is built, the name of a victim of a sexual offence or of a child is shown and handed out like
   any other name. Do not put such a case into the program.
2. **The private installation has never been run whole.** `docker-compose.private.yml` refuses to start while a protection is missing, but
   nobody has started it with a real scanner, identity provider, certificate and firewall ([README-DEPLOY.md](README-DEPLOY.md)).
3. **No network rule was ever checked,** neither firewall nor name server. What they must do: `docs/DEPLOYMENT-TOPOLOGIES.md`.
4. **There is no backup job.** A restore brings back what was erased and forgets the requests, so erasures have to be repeated by hand.
5. **Nobody has measured it on papers of an agency.** This needs written permission first: `docs/real-fir-evaluation.md`.
6. **No legal review:** electronic evidence, data protection, what an FIR may be used for, erasure, licences.
7. **A court erasure cannot be carried out.** `/admin/erasure` only rehearses it, and no setting changes that. No screen sets a legal hold.
8. **No message is sent to anybody.** Alerts, waiting approvals and urgent requests are seen only by those who look: name who looks daily.
9. **Personal data of people unrelated to a case is not removed** before it enters the graph.
10. **No load, failure or penetration test** on the real server.

### Sign-in and access

- `REQUIRE_MFA` is on by default and cannot be off in production. The local stack sets it only with `DEMO_REQUIRE_MFA=true`; without it, only
  accounts that have set up an authenticator are asked for codes, also before a sensitive action.
- An authenticator older than `SECOND_FACTOR_MAX_DAYS` (90) has to be changed. Lost phone and codes: another administrator resets it, or a
  supervisor or cyber security head with `bun run second-factor:reset`. Fill both posts at each station before the first case.
- Nobody approves own work. At a station with one supervisor that person's own requests wait. The sample accounts have two who can approve.
- **Warrants have no screen**; they are asked for and approved over the API (`/api/warrants`). Only two are enforced: tower dump and the
  watch-list of accounts. The other kinds, also `SENSITIVE_PERSON_PROFILE`, can be approved but nothing asks for them. A protected name opens
  with the right, a fresh code and a written reason; naming the order is optional. Money trail and UPI graph need no warrant (D-074).
- **More without a screen:** a request for a sensitive file of one's own case (`POST /api/access-requests`), emergency access (the web app
  only lists and reviews it), and the working copy of a file (the button gives the original).
- An officer who may download takes routine files of an own case without a grant. SENSITIVE and RESTRICTED need an approved one. The original
  always needs its own right, a fresh code and a reason.
- `AUTO_APPROVE_SAME_DISTRICT_VIEW` is on: a routine request to view a routine file of the same station is approved by the program.
- `ACCESS_ALLOWED_CIDRS` is empty, so every network is allowed. It covers RESTRICTED cases only and knows IPv4 only. Leave
  `RESTRICTED_REQUIRE_REGISTERED_DEVICE` off: no route hands over a device, so every RESTRICTED file would be refused.
- `TRIPWIRES_ENABLED` (decoy records) is off until a lawyer agrees. The insider risk score counts only refused case reads and decoy hits.
- The download budget is counted by day only. Its message offers a fresh code, but a code does not lift the limit.
- `JML_WEBHOOK_SECRET` is empty, so notices of the personnel system are refused: end the account of somebody who leaves by hand.

### Evidence and documents

- **An FIR is kept apart and never counts as proof.** Every PDF and Word upload is asked "Is this an FIR?"; without an answer it waits. A
  picture without a type that the reader does not recognise is not asked about and passes as evidence.
- **Case packages hold redacted copies only.** Pictures, scans and recordings are never in one, nor are calls, charts and the time line. The
  approver has to read the preview, because spellings can be missed. Officers' names stay visible, and `report.pdf` has no Hindi font. A file
  that is locked stops the export of its case. A released package cannot be called back once it is downloaded.
- The money watch-list CSV is not masked. Only the working copy of a picture carries the invisible mark; it is not reliable after JPEG and
  lost on resizing. Originals carry none.
- Old `.doc` and `.xls` files, MP3, M4A and `.eml` are refused, and a WAV file above 4 GB.
- PDFs are read up to 500 pages, 20 at a time. The document service has no memory limit in Compose; two hostile files could use over 6 GB.
- Signatures in PDFs: `SIGNATURE_TRUST_FOLDER` holds no certificate, so none is trusted. No real signed paper was tried.
- External timestamps (`TSA_URL`) and ledger checkpoints: the code exists and nothing calls it.
- Crops, screenshots, mirrored and translated copies are not found. A person in several files is one record each until an officer links them.
- Checks of one file are never added up to a score, on purpose (D-119). Only comparisons of sums can be contested. Comparisons of statement
  balances start over the API only. A correction that the page does not bear out waits for a second officer.
- Times in a file and the officer's statement prove nothing. `.xls`, SVG, XMP, maker notes and GPS are not read.
- Call tables: the same message in two phones counts twice, a wrong phone clock cannot be corrected, short senders are refused, contacts and
  the text of messages are not stored. Proposals: `docs/implementation/M34.md`.
- Recordings are played from a copy that the server makes (M38). It is not evidence. A determined officer can save what the browser gets;
  `MEDIA_PLAYING_COPY=false` stops the making and the playing. Recordings read before M38 have no copy until they are read again.
- Large recordings: set `CLAMAV_MAX_MB` (100) to what ClamAV really takes (`MaxFileSize`, `MaxScanSize`, `StreamMaxLength`). A larger file
  stays locked. The document service needs 12 GB of temporary disk, Linux 5.13 or newer with Landlock, and the browser https or localhost.

### Data handling

- Every file stays locked until the scanner says it is clean. On the local stack `ALLOW_UNSCANNED_FILES` is on, and the files say so. Infected
  files are kept, and nobody can remove them yet.
- Original and working copy take twice the size of a file until the copy is unused for `WORKING_COPY_DAYS` (30). Both lie on one machine.
- Changes made past the application are reported under Audit log > Outside changes, by the service `record-collector`. Everybody uses one
  shared account until `bun scripts/setup-env.ts --own-accounts` and `bash scripts/dev-up.sh --recorder` were run
  ([docs/direct-access.md](docs/direct-access.md)). Nothing protects against the owner of the machine; a second one (`RECORDS_FORWARD_TO`) at
  least shows a change. The ledger's database is not watched. The logs `pglog` and `objectlog` hold typed statements and are never cleared.
- Nothing is erased by age. The retention job at most archives closed cases (`RETENTION_DRY_RUN=false`), audit entries stay, and no job uses
  `CHAT_RETENTION_DAYS`. Dormant accounts are found in the audit log, so keep at least `DORMANT_DAYS_THRESHOLD` (90) days of it.
- Claims, findings, reviews and answers can only be added. A file with a version row cannot be deleted. A real erasure needs its own migration
  and has to cover every place in `server/src/ops/erasure/places.ts`, the `Evidence` nodes in Neo4j and the backups.
- Data comes in by signed-in upload only. There are no keys for automatic feeds.

### Outside services

- `EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS` is `NONE`: no case data goes to an outside model or to Pinecone, not even of a ROUTINE case. The
  private profile allows only that. Name an own model server in `IN_BOUNDARY_HOSTS` and `EGRESS_ALLOWLIST`. Vectors already in Pinecone stay.
- The second reader (`docs/implementation/M20.md`) sends parts of files outside. It needs its key, the names of its
  features, a monthly limit above 0, for pictures one more setting, the setting above at `ROUTINE`, and an approval recorded on
  `/admin/second-reader`. It never takes a
  case that is not ROUTINE or has a protected person. The provider keeps what it gets for 30 days and has no region in India: the agency has
  to accept that in writing. It was measured on invented papers only. Emptying the list of its features stops it.

### Updating and going back

1. **Migrations first.** The set-up container applies them at each start and, with separate accounts, gives the rights on new tables.
2. **Build all images from the same code**, the documents image first (its build needs ffmpeg.org and videolan.org). They belong together.
3. **Server and web app together.** An old page gets 428, a new page at an old server 404. Tell officers to load open pages again.
4. Start the name reader once with both real models. Its log must not say `Failed to load`.
5. An `.env` from before the small start has no `COMPOSE_PROFILES`: add `--all` once where names, faces or the recorder were in use.

Never change: the ledger's signing key (all older entries would fail) and `AADHAAR_MATCH_KEY` (older files would no longer match). Never
replace `BETTER_AUTH_SECRET` or `INTERNAL_SERVICE_KEY` by hand: `bun scripts/change-secret.ts`, see `README-DEPLOY.md`.

Tables and columns of the packages can stay when older code runs again. Before that:

| Going back before | Do first, or what goes wrong |
|---|---|
| M01, M02, M03 | Do not. Old code deletes a whole case, opens flagged files, sends sensitive data out |
| M14 | Never process a stored recording again; the old code tries its PDF reader |
| M15, M16 | Close open exports and erasure requests. Old code hands out packages without approval, and with originals |
| M22 | Tell the officers. Old code ignores the second officer and lists corrected results as ordinary ones |
| M23 | Set `ALLOW_UNSCANNED_FILES=false`; finish or cancel uploads in parts |
| M25, M32 | Never drop `fir_answer`; it holds what officers stated |
| M26 | No file may wait in quarantine; the old code cannot open it |
| M27 | Look at open reports; before a long run switch the triggers `direct_change` off |
| M30 | Give new designations an old one, turn `UPLOAD_ONLY` into a revoked `VIEWER`; old code cannot read them |
| M31 | Finish an open change of the service key |
| M38 | Do not read recordings other than MP4 and WAV again; the old reader refuses them. Files above 10 MB no longer pass the web app |

### Old data that stays wrong until somebody acts

- Files read by an earlier version say "not known", "not compared yet" or "not checked yet" until they are read again:
  `POST /api/evidence/{id}/reprocess`. The button "Read again" stands only where a step failed or was left out.
- PDF and Word files already in a case wait for the FIR answer, and results on them do not count until then. How many: query in `M32.md`.
  Older claims, findings and links that rest on an FIR: query in `M25.md`.
- Packages made before M15 cannot be downloaded, and those made before the name rules (D-116) are out of date. Make them again.
- Call tables imported before M34 keep wrong times, directions and numbers until they are imported again.
- Records that earlier versions joined by name are listed on the case's Review tab and cannot be split; names stored before D-081 count as
  sure; people wrongly marked as suspects are found only partly (`M05.md`).
- On a server that had no scanner, all files are locked after the update until one has checked them.

### Not decided yet

- **By the agency and its lawyer:** the questions of [M16-policy-decisions.md](docs/implementation/M16-policy-decisions.md) (legal hold, life
  of backups, erasure after a restore, append-only records), what an FIR may be used for, and which findings may go to court.
- **Judgement calls to confirm:** `EVIDENCE_GAP_HOURS` (72), `EVIDENCE_BEFORE_OFFENCE_DAYS` (365), `FIR_INTAKE_HOURS` (72), how
  long chats are kept, and the weights of map, identity, time and money hints (D-067, D-075, D-079, D-080).
- Whether a recording too large for the scanner should stop the export of its case (M23), and whether the text inside a printed report should
  be offered where its two readings differ (M33).
- How a collector may read `/metrics` (today only a signed-in administrator), how long a recovery may take and how much work may be lost.

### Running it for an agency

- What an operator has to do: [docs/OPERATOR-WORK.md](docs/OPERATOR-WORK.md). Runbooks: `server/docs/runbooks` (`migration.md` ends at M16).
- `docker-compose.private.yml` starts everything and downloads nothing: the Neo4j plugins and the models have to be in their volumes before.
- `bun run ops:status` in `server` shows health and stuck work. Queued work that failed six times is not tried again by itself. The alert
  rules in `server/ops/grafana` have never been loaded.
- FFmpeg with libvpx, libopus and dav1d, base images and pinned packages get no security fix by themselves; versions and checksums are in the Dockerfiles. `gliner` is
  installed past its own limit (D-120), and the Python base image has two known HIGH findings (`M28c.md`).

### For developers

- Code that uses a file as proof calls `assertMayProve` (`server/src/evidence/fir-check.ts`); lists use `EVIDENCE_FILES` or `FIR_FILES`.
  Readers of a file go through `server/src/evidence/copies/working-copy.ts`, approvals through `server/src/auth/own-work.ts`.
- A new route goes into `server/test/fixtures/routes-by-role.txt`, a new model into `server/src/ops/erasure/places.ts`, a new check into
  `server/src/evidence/checks/check-table.ts`. Raise `VERSION` in `find-copies.service.ts` when its rules change.
- A migration that replaces `direct_watch_list()` must carry `stored_copy` and `announced_write`. Scripts that sign in use
  `server/scripts/browser-check.ts`. `requireGatewayToken` hangs on no route.
- The benchmark has no cases for redacted exports and erasure yet. The scripts in `server/scripts/k6` are not load or failure tests.

### Legal and licensing

- **Map:** no basemap is included. Put `india.pmtiles` into `client/public/tiles` before the build. `NEXT_PUBLIC_MAP_TILES_URL` in `.env` does
  nothing in Docker: neither Compose file hands it to the build. OpenStreetMap data is under the ODbL, and its international boundaries differ
  from India's official ones: use an approved layer. The map has no jurisdiction borders (D-023).
- **Face matching:** the default engine is OpenCV YuNet and SFace. The InsightFace models are for research only without a licence, and the
  service does not start with them until `FACE_MODEL_LICENSE_ACK=true`.
- Packages whose licence the owner has to decide on: `bun scripts/check-licences.ts server client ledger-service`, marked `OWNER`.
- Face matches, inferred links, scores and chat answers are leads. A person has to check each one against the source.
