# Changes made without the application

For the person who runs the servers, and for the administrator and the officer in charge who read a report.

The application writes down everything that is done through it. Somebody with an account for the file store or the
database can also change a file or a row directly. The system finds such a change, locks the file, and says which
**account** made it, from which address, when and with which program, as far as that was recorded.

An account is not a person. Nothing here can show who sat at the keyboard, and whoever owns the machine can switch
the recording off. "What this cannot tell" below is part of the answer.

## 1. Accounts

Without this step everybody uses one key for the file store and one account for the database. The system still works
and still finds changes, but the health view (`/readyz`) and Audit log > Outside changes say: "one shared account: a
direct change could not be traced to a person".

| Account | Database | File store | May |
|---|---|---|---|
| Application | `crimenet_app` | `S3_ACCESS_KEY_ID` | Write new files and rows, change states. Not: change a fingerprint, a name or a finished result, delete an original, change tables or triggers. In the file store it may remove only what lies under `intake/`, `quarantine/` and `working/` |
| Document service | none | `S3_DOCUMENTS_ACCESS_KEY_ID` | Read files |
| Backup | `crimenet_backup` | `S3_BACKUP_ACCESS_KEY_ID` | Read everything, change nothing |
| Migrations | `crimenet_migrate` | none | Change tables. Used by the set-up only |
| Recorder | `crimenet_recorder` | none | Add records. It cannot read a case |
| Each administrator | a name of their own | the same name | `maintain`: keep it running, read no table, list files. `repair`: also change rows and files, every change is recorded |
| Owner and root key | `crimenet` | `S3_ROOT_ACCESS_KEY_ID` | Everything. For the set-up only: lock the two passwords away |

### Once, for a new or a running stack

```bash
bun scripts/setup-env.ts --own-accounts   # fills the ten settings in .env that are still empty
bash scripts/dev-up.sh --recorder         # with the recorder, which a plain start leaves out
```

The set-up container creates the accounts, gives the tables to `crimenet_migrate` and moves the application to its own
account. It runs at every start and changes nothing that is already right. The key the application used so far keeps
its name and stops being the root key. Files and rows are not touched. All ten settings are needed; with only some of
them the set-up stops and names the missing ones.

On a stack that was already recording, this is itself a change of the recording, so **one report "The recording itself,
or the accounts, were changed" is expected now**. Read it, and close it as described in section 3. The same happens after
an update that changes what is recorded, and after a restore from backup. A restart of the database or the file store is
reported too ("records are missing"), because nothing is known of the moments before it. On a new stack the first set-up
is not reported.

From then on the database asks for a password inside its own container too. Commands that ran without one need it:

```bash
docker compose exec -e PGPASSWORD postgres pg_dump -U crimenet_backup -d crimenet --format=custom > crimenet.dump
```

After an update that adds tables, the set-up has to run again with the same command, because the rights are given table by
table. `bash scripts/dev-up.sh` does it at every start.

Demo scripts that rewrite or delete existing evidence rows (`demo-data`, a second run of `sandbox:demo`) are refused for
the application's account. Use them on a stack without separate accounts.

### For each administrator

```bash
docker compose run --rm setup bun run accounts add ravi --level maintain   # shows two passwords once
docker compose run --rm setup bun run accounts add ravi --level repair     # more rights, new passwords
docker compose run --rm setup bun run accounts list
docker compose run --rm setup bun run accounts end ravi                    # when the person leaves
```

`--only database` or `--only files` gives one of the two. One name per person, never one for a team. Give `repair` for
the time of a repair and `maintain` again afterwards. An ended account cannot sign in, and its name stays in the
records. Every one of these commands raises a report: expected, and worth a look all the same.

## 2. What is recorded, and where

| Source | What | Kept in |
|---|---|---|
| Log of the file store | Every write, copy and delete, every change of accounts or rules, also refused ones | volume `objectlog`: `s3.log`, `admin.log` |
| Log of the database | Sign-ins from outside the application, changes of tables and accounts, statements of people and of the owner that change something | volume `pglog`, one file per day |
| Triggers in the database | Each change of a protected row not made by the application, or of a column that never changes: account, program, address, time, transaction, table, id, a fingerprint of the row before and after | table `direct_row_change` |

The service `record-collector` reads all three every ten seconds and adds them to one chain in the table
`direct_record`. Every fifteen minutes its hash goes to the ledger, which has its own database. Once a minute it asks
the store and the database for something with a name of its own and looks for that name in their logs. When it does not
turn up, or when the recorder itself is silent for three minutes, that is a report too.

Every ten minutes the server hashes stored originals again, up to `STORED_CHECK_MB_PER_RUN` megabytes: first those for
which the store shows another size or time, then those never checked, then the ones checked longest ago. This keeps the
time between "last known to be good" and "first found changed" short.

**What the application writes itself.** Before the server writes or removes a file it notes that in the table
`announced_write`: the name in the store, what it is about to do, and when. A line in the store's log with the application's key is
expected only when one such note fits it, and each note is used once. Everything else with that key is a report: a second write to
an original, a write nobody announced, a removal nobody announced. The note cannot be changed or removed by the application's
account.

Not recorded: what a person reads, typed text, screens, how often somebody works. Words of a case are not copied into
the records. The database's own log file does hold the statements that people type into it, values included; the
recorder takes only the first word and the table names from it. Treat the volume `pglog` like a backup of the database.
Because the database writes to files now, `docker logs` of the database is nearly empty.

**Keeping the log files small.** Nothing removes them. Delete day files of `pglog` older than your retention period.
For the store: rename `s3.log` to `s3.log.1`, run `docker kill -s HUP <objectstore container>`, wait a minute, and only
then compress or move it. A log that is cut or emptied is reported as missing records.

**A second machine.** `RECORDS_FORWARD_TO=tls://logs.example:6514` sends a copy of every record to a log server
(RFC 5424), so that it survives whoever owns this machine. Off by default. The host has to be in `IN_BOUNDARY_HOSTS`,
otherwise the recorder does not start. This is the only step that helps against the owner of the machine.

## 3. Reading a report

Audit log > Outside changes, for administrators and auditors. The officer in charge sees it on the case (Evidence) and
on the file: "This file was changed outside the application". Such a file cannot be opened, checked or exported.

| It says | It means |
|---|---|
| The account X is recorded for this change | One personal account wrote to exactly this file or row at that time. Ask its holder; the password may have been used by somebody else |
| Several accounts are recorded | More than one wrote in that time. The records do not show whose change is there now |
| ... and it is a shared one | The root key, the owner, or a service. It leads to nobody. Find out who had that password |
| Not known. No record names an account | The recording was running, and saw nothing. The disk of the store was changed directly, or somebody with full rights hid it. Look at who can sign in to the machine itself |
| Not known. Records are missing | The recorder was away, a log was emptied, the store or the database was restarted, or a trigger was off. The report lists the times: "No records from 10:02 to 10:41" |

"Read late" is not a gap: the recorder was away, and read the logs afterwards.

What to do:

1. Do not repair, overwrite or delete anything. The file as it is now shows what was done.
2. Copy the present file and the logs of that day to a safe place.
3. Take the good copy from the backup and compare its SHA-256 with the recorded one in the report.
4. Tell the officer in charge of the case, and ask the holder of the account.
5. When both agree, somebody with a `repair` account puts the good copy back under the same name.
6. An administrator and the officer in charge (a supervisor of the case) each open the report, write what they found and
   confirm. If no case is concerned, the auditor is the second person. The file is hashed once more, and only a right
   file opens again. Anything new that happens in between asks both to look again.

If only a row was changed, for example a file name, and the stored bytes are right, two looks accept the row as it
stands. The report keeps saying what was changed.

## 4. What this cannot tell

- **Who the person was.** An account, an address, a time and a program, nothing more. An address can be a gateway of
  Docker or a VPN that many people share.
- **What the owner of the machine did.** They can change files on the disk, stop the recorder or edit its tables. The
  hash on the ledger and the copy on a second machine show that something was changed, not by whom. With only this
  machine there is no protection against its owner.
- **A superuser who hides.** The owner of the database can silence the statement log for a session and switch triggers
  off and on again without a trace. What stays is the sign-in with its address, and the row that no longer fits.
- **The database of the ledger** is not watched. FIR files that have no case yet are watched through the log, but not
  hashed again in turn.
- **The recorder's own account** could add false records if its password is stolen. It cannot change or remove one.
- **Somebody who holds the application's own passwords**, for the database and the file store together. They can write the note first
  and then the file. The bytes then no longer fit the recorded fingerprint and the file is locked, but the account is a shared one.
- **Anything before the recording began.** The report says so.

## 5. Checking it

`bash scripts/prove-outside-change.sh` shows all of this on throwaway services with invented files, in about two minutes.
