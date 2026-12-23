# What needs an operator

The program cannot do these things, and nobody has done them. **State today: a demo with invented data on one computer
can be shown. Use with real cases needs everything marked "before real data", and a review by somebody other than the
authors.** Doing all of it is not a certificate of anything.

## Before real data

| Work | Who | Where it is explained |
|---|---|---|
| Real secrets, made on the server, kept in a safe with two named holders | Operator | `README-DEPLOY.md`, "Private installation" |
| Sign-in secret: a new one at least every 180 days; service key: when somebody who knew it leaves. Both by command | Operator | `README-DEPLOY.md`, "Changing sign-in credentials" |
| Somebody who looks at security alerts every day, also at "This was not me". No message is sent | Agency | `README-DEPLOY.md`, "Too many tries to sign in" |
| Ledger signing key: made once, sealed copy, never changed | Operator | same |
| Certificate for `PUBLIC_HOST`, its renewal, the TLS proxy | Network team | same |
| Identity provider: a client for this address, password rules, end of sign-ins when somebody leaves | Identity team | `server/src/auth` accepts OIDC or Google |
| Real virus scanner with daily signature updates, tested with the EICAR file | Operator | `CLAMAV_HOST`; the demo's scanner is a stand-in that finds nothing |
| Firewall and name server that allow named hosts only; refusals kept as evidence | Network team | `docs/DEPLOYMENT-TOPOLOGIES.md` |
| Disk encryption of the server and of every backup | Operator | not part of this repository |
| Backups: a timer, encryption, a copy off this machine, a restore on another machine | Operator | `server/docs/runbooks/backups.md` |
| How long backups live and who repeats an erasure after a restore | Agency and legal | `docs/implementation/M16-policy-decisions.md` |
| Time from NIC or NPL servers | Operator | `server/docs/runbooks/ntp-config.md` |
| Logs: where they are kept for 180 days and who may read them. Docker deletes the oldest ones | Operator | `server/docs/runbooks/monitoring.md` |
| Somebody who is called when `ops:status` fails, day and night | Agency | same |
| Once, when an installation that has cases gets the protected marks: `bun run protect:victims`, then the same with `--yes` | Operator | `docs/implementation/M37.md` |
| Neo4j plugins and models filled beforehand, with their checksums | Operator | `README-DEPLOY.md` |
| Approved issuer certificates for signatures in PDFs | Agency | `SIGNATURE_TRUST_FOLDER` |
| Load, failure and penetration tests on the real server | Independent testers | not done |
| Legal review: data protection, electronic evidence, licences | Lawyers | `HANDOFF.md` |

## CI on GitHub

The workflow `.github/workflows/main.yml` was checked on a developer's computer. **It has never run on GitHub.**
Someone with administrator rights of the repository has to:

- [ ] Run it once on a branch and look at the time of each job and the free disk space of `documents` and `integration`.
- [ ] Protect `main`: a pull request, one review by another person, no force push, and these checks required: `server`,
      `ledger`, `client`, `ner`, `face`, `documents`, `drift`, `dependencies`, `restore-drill`, `integration`. The older names
      `verify` and `security-scans` no longer exist and would block every merge.
- [ ] Allow only actions that are pinned by commit, keep the default token read-only, and require approval for runs from
      forks.
- [ ] Give it **no secret**. No job needs one. Case files, settings files and logs of a real installation never go there.
- [ ] Decide who looks at new versions of actions, images and packages, and how often. Pinned versions do not get
      security fixes by themselves.

`dependencies` failed until M28c because of `transformers` and `starlette`; both are updated, see
`docs/implementation/M28c.md`. When it fails again, update the package or accept the finding in writing.

`gliner`, the name reader, is installed past its own limit for `transformers`. Before a release: start the name reader once
with both real models and compare the names it finds in a known text (done for GLiNER on invented texts, not for IndicNER). Its log must not say `Failed to load`.

## Decisions

- How a collector may read `/metrics` (today: a signed-in administrator only).
- Licence questions named by `bun scripts/check-licences.ts server client ledger-service`, marked `OWNER`.
- Time a recovery may take, and how much work may be lost. Both decide how often a backup is made.
