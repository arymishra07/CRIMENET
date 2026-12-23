# Measuring the program on real FIRs

Not done, and **not part of the benchmark** (`scripts/benchmark.sh`). The benchmark uses invented files and says nothing
about how the program does on real papers. No number of the benchmark may be quoted as a result on real FIRs.

This page lists what a separate measurement on real papers needs. Nobody may start it before everything under "Before it
starts" is there in writing.

## Before it starts

| Needed | From whom |
|---|---|
| Written permission for this purpose, naming the files or the way they are chosen, the people, the machine and the last day | The police authority that holds the papers, after its legal officer has checked it |
| A decision on cases that must stay out: sealed ones, children, sexual offences, protected witnesses, running operations | The same authority |
| A named person who is responsible, and one who may stop it at any time | The same authority |
| A machine of the authority, inside its own network, with an encrypted disk and no way out. Disconnecting it is better than a rule in a firewall | Its technical officer |
| At least two people who may see these papers, to read the right values, and a third for cases they disagree on | The authority |

## How it is done

1. **Bring the program to the papers.** No page, value, picture, name, file name or fingerprint leaves the machine. Install a
   fixed version of the code and of the document image from a medium, and write both down.
2. **Settings:** `EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS=NONE`, `EGRESS_MODE=airgapped`, no language model outside the network, a real virus scanner, a new database that is
   used for nothing else. Watch outbound traffic at the network card as well; expected: none.
3. **Choose before looking.** Draw the files by chance from a list, for example by station, year, language and kind (made on
   a computer, scan, photograph, form filled in by hand). Do not leave out the difficult ones. Count the files that were
   refused or could not be opened, with the reason.
4. **Split by source.** Whole stations or whole form layouts are held out. Nobody changes a rule after seeing a held-out
   file; if that happens, the file no longer counts as held out.
5. **The right values come from people, not from the program.** Two people read each file alone, without seeing what the
   program found, and write down each value or "cannot be read". The third settles differences. Report how often the first
   two agreed: the program cannot be measured more finely than people agree.
6. **Count the same things as the benchmark:** exact, open and wrong for each field, false confirmations, missed
   contradictions, places on the page, refused files, time. Always as a count out of a count, seen and held-out sources
   apart. For files that were drawn by chance, give the 95% interval as well (`interval` in
   `server/scripts/benchmark/score.ts`). Files of one station resemble each other, so count stations too.
7. **Measure people's work** with officers who agreed to it: time for a review with and without the program, and how often a
   wrong value of the program was noticed. This decides whether it helps; the benchmark cannot show it.

## What may leave the machine

A page with counts, after the responsible person has read it: no names, numbers, quotes, pictures or file names. Groups
with fewer than 10 files are put together with others, because a small group can point to a single case.

## Afterwards

Delete the working copies, the database, the file store and the logs, as the permission says, and have it confirmed in
writing. The program keeps an audit log and a ledger that are made not to be deleted: use a separate installation, so that
the whole of it can be removed.

A finding of this measurement becomes a new **invented** file that shows the same difficulty. That file goes into the
benchmark; the real one does not.
