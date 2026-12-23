# Before a penetration test

**No penetration test has been done.** This list says what a tester will find, so that nobody ticks a box too early.

- [ ] TLS: not in this repository. The agency's proxy has to provide it, and has to be tested.
- [ ] Encryption between the services and of the disks: not there.
- [ ] Certificates between services: not there; one shared service key.
- [ ] The server's own database account with few rights: written and tested, but the stack for one computer uses the owner's account.
- [x] A second factor cannot be switched off in production (`server/src/config/env-schema.ts`).
- [x] No secret is in the repository; CI looks for them. Every computer makes its own.
- [x] The hash of each day of the audit log goes to the ledger (`server/test/audit-anchor.test.ts`).
- [x] Every route needs a sign-in and a permission (`server/test/route-registry.test.ts`, `server/test/route-roles.test.ts`).
