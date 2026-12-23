# Backup and recovery

**No backup job is part of this repository.** An installation has no backups until its operator sets them up. How
often, how long they are kept and how much time a recovery may take are for the agency to decide; nothing here
promises a time.

## What has to be saved

| What | How | Without it |
|---|---|---|
| Main database (`postgres`) | `pg_dump --format=custom` | Cases, people, decisions and the audit log are lost |
| Ledger database (`ledger-db`) | `pg_dump --format=custom`, kept apart from the main one | The second record of every file is lost |
| File store (`objectdata`) | Copy of all objects, after the databases. `quarantine/` has to be in it; `working/` can be left out | The evidence itself is lost |
| `.env.private` | Sealed, not next to the backups | Authenticators cannot be read, exports are signed with another key |
| Ledger signing key and its name | Sealed, not next to the backups | Every older entry of the ledger fails its check: the ledger knows one key only |
| `CRIMENET_VERSION` of the running release | Written on the backup | The restored database may not fit the program |

Not saved: the graph and the job runner. The graph is made again from the database, case by case. Jobs that were under
way are lost; files that stay at "processing" have to be processed again.

**Databases first, then the files.** A file is stored before its row is written. In this order every row in the backup
has its file. In the other order some rows would point at nothing.

A file that moves from `quarantine/` to its original while the backup runs is in the backup at one of the two places, or at both.
The system finds it at either after a restore. `quarantine/` holds files that exist nowhere else: those that are infected or could
not be scanned yet. `working/` holds only copies, and they are made again from the originals when somebody opens a file.

A backup holds everything the system holds. Encrypt it before it leaves the machine, keep one copy off the machine that
the server cannot overwrite, and write down who can read it.

## Make one

```
C="docker compose -f docker-compose.private.yml --env-file .env.private"
$C exec -T postgres  pg_dump -U crimenet -d crimenet --format=custom > main.dump
$C exec -T ledger-db pg_dump -U ledger   -d ledger   --format=custom > ledger.dump
```

Then copy the bucket `S3_BUCKET` with an S3 tool, or take a snapshot of the volume, and write down the SHA-256 of
both dumps.

## Restore

Restore to **new, empty** services. Never over a running database: keep the damaged one until somebody has looked at it.

1. Start only `postgres`, `ledger-db` and `objectstore`, all empty.
2. For both databases: `pg_restore --exit-on-error --single-transaction --no-owner`.
3. Copy the files back to the bucket.
4. Put the sealed settings and the ledger key back. Use the release that is written on the backup.
5. **Before anyone signs in, repeat what was erased or removed after the backup.** See below.
6. Start the rest. `bun run ops:status` has to show `ok` for every service.
7. Rebuild the graph for each case: `bun run graph:rebuild --case <id>`.
8. Check the audit log and the ledger, and open some files. A damaged file is refused when it is opened. On a file, "Compare now"
   reads the original again and compares it with what was recorded.
9. Write down what was lost: everything between the backup and the damage.

## Erasure after a restore

A restore brings back whatever was removed after the backup, and forgets the request for it. The drill shows both. So:

- Keep the receipts of erasures (M16) outside the database. A receipt holds no case id; the agency needs its own sealed
  list that says which case a request was about.
- A named person compares that list with the restored system before it is opened.
- Real erasure is off today (M01, M16). Nothing in CrimeNet can repeat one. How long backups live and who repeats an
  erasure are open questions in `docs/implementation/M16-policy-decisions.md`.

## The drill

`bash scripts/restore-drill.sh` does all this with invented data on throwaway services: make, back up, change, destroy,
restore, compare. It compares every table by count and hash, the database rules and sequences, the SHA-256 of
every file, the ledger's chain and the audit log. It shows that the method and the scripts work with this version. It
says nothing about an installation's own backups. Restore one of those on a separate machine at a fixed interval, and
write down the date, the time it took and who did it.
