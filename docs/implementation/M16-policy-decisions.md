# M16: what the agency has to decide before a real erasure

Production erasure is off. This paper lists where duties pull in different directions and what somebody has to decide.
It gives no legal advice and names no law as the answer. **Every question marked "legal" is open** and needs the
agency's legal adviser. The rehearsal follows the working rule in the third column until then.

## Where duties conflict

| Subject | The conflict | What the rehearsal assumes | Open question |
|---|---|---|---|
| The order and the evidence | An order can ask for data that is evidence in this or another trial, an appeal or a complaint | A legal hold stops everything, whatever the order says | Legal: which one goes first, and who says so in writing? |
| Records shared with another case | A person, number, account or file can serve two cases | It stays, complete, and is counted as shared | Legal: may it stay whole, or must the reference to this case go from it? |
| Ledger | Entries are chained; taking one out breaks the proof for all later ones | Hashes and ids stay | Legal: does a SHA-256 hash of a file still count as data of the case? |
| Audit log | It has to show who did what. The database refuses to change or delete an entry. Reasons in it are free text | It stays | Legal: for how long, and what if a reason names a person? |
| Append-only records of M08 | Findings, claims, readings and reviews are kept so that nobody can rewrite them. They hold values from the files | Counted as "would be removed", shown as blocked | May they be removed at all? If so, by which separate, reviewed change? |
| File record and case record | Version, receipt and access rows point to them | The row stays, emptied, with its id and hash | Legal: is an emptied row with a hash an erasure? |
| Who had access, warrants, exports, receipts | They prove that access was lawful, and they hold free text | They stay | Legal: how long, and must free text be read and blacked out? |
| Backups | They hold everything until they expire. A restore brings it back | They stay, with an end date if one is set | How long are backups kept? Who repeats an erasure after a restore? |
| Object store versions and locks | A bucket can keep old versions or refuse removal for a set time | Not looked at, checked by hand | Is versioning or a lock on? For how long? |
| Copies outside | Downloads, prints, exports given to a court or a laboratory | Listed by receipt, checked by hand | Legal: must holders be told, and by whom? |
| Outside services | Job history, logs, model providers | Checked by hand | What do the contracts say about keeping data? |

## Decisions needed

1. **Legal hold.** The field exists on a case, but no screen or route sets it. Who may set it, who may lift it, and
   does lifting it need two people? Until then it can only be set in the database.
2. **After a hold.** The approvals given before a hold stay valid, but the case is counted again and the rehearsal starts
   anew. Is that enough, or must both people approve again?
3. **Who may ask and approve.** Today: an administrator asks, a supervisor who answers for the case and another
   administrator approve. An agency with one administrator cannot complete this. Is a third role needed?
4. **Who signs the checks by hand,** and what do they leave as proof? Today an administrator ticks them.
5. **Backup period.** It is read from the retention policy with the name `BACKUPS`. Nobody has set one, so the screen says
   that the end is not known. No backup job is part of this repository.
6. **What the receipt may say.** It holds ids of the request and of officers, times and counts. Is that acceptable to give
   out, and who receives it?
7. **Shared records.** When it is unclear which case a record came from, it stays. Is that the right side to err on?
8. **Order of retention rules.** What applies when a retention period has ended but a hold, an order or an appeal has not?

## Before anybody builds a real one

Written answers to the above; a separate review of the change to the append-only tables; removal steps for each store
that can be repeated safely; a trial on a restored copy with invented cases; a procedure for restores; and a new
decision in `docs/fix/DECISIONS.md` that replaces D-089. Nothing in M16 can be switched into that role.
