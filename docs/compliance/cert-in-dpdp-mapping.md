# What the program contributes to CERT-In and DPDP duties

**This is not a statement of compliance.** Nobody with a legal or audit mandate has looked at it. It says for each duty what the program
does, and what is left to the agency. Which rules bind a police body, and which exemptions apply, is a question for its lawyers.

## CERT-In directions of 2022

| Duty | What the program does | What it does not do |
|---|---|---|
| Report an incident within 6 hours | A runbook with the steps: `server/docs/runbooks/incident-response.md`. Alerts stand on a screen | It sends no message to anybody and reports nothing by itself |
| Keep logs for 180 days | Audit rows are never deleted by the program; the retention job only counts how many are past `AUDIT_RETENTION_DAYS` | Logs of the containers: Docker deletes the oldest ones. The operator has to collect them |
| Time from NIC or NPL servers | A sample setting for the server: `server/docs/runbooks/ntp-config.md` | No time service is part of the stack; the program takes the time of the computer |

## Digital Personal Data Protection Rules 2025, reasonable safeguards

| Safeguard | What the program does | What it does not do |
|---|---|---|
| Encryption, masking | Phone numbers, accounts and identity numbers are masked; opening one asks for a reason and a fresh second factor, and is recorded | Names are masked only for a person marked as protected, and nobody can set that mark yet. No encryption of single fields in the database, none between the services of the stack. Disk encryption and TLS are the operator's |
| Access control | Rights by role, by case and by grant with an end; a second officer for exports of sensitive cases | Names on the link chart and in its analysis are not masked |
| Logging | Every read of case data is an audit row. The rows form a hash chain, and the hash of each day is put on the ledger | The ledger is one service run by the same operator, not an independent witness |
| Backup | Commands for backup and for a restore drill: `server/docs/runbooks/backups.md` | No timer, no second place, no recovery to a chosen minute |
| Erasure | A court-ordered erasure can be asked for, approved by two people and rehearsed | It cannot be carried out; that is switched off (`server/src/ops/erasure.service.ts`). What the agency has to decide first: `docs/implementation/M16-policy-decisions.md` |
