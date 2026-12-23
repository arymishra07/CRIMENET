# Key Rotation

## Session Secret (BETTER_AUTH_SECRET)
Do not replace the value by hand: that locks out everybody who has an authenticator. `bun scripts/change-secret.ts sign-in`
puts a new one in front and keeps the old ones. `ops:status` tells its age and says `CHANGE` after 180 days. Follow
[Changing the sign-in secret](../../../README-DEPLOY.md#changing-the-sign-in-secret).

## Ledger Signing Key (LEDGER_KEY_FILE, LEDGER_KEY_ID)
Do not change it. The ledger checks every entry with the one key it has, so all entries signed with an older key would
fail. Changing it needs a ledger that knows several keys, and that is not built.

## Export Signing Key (EXPORT_SIGNING_PRIVATE_KEY)
1. Generate new Ed25519 pair.
2. Publish the new public key to the central registry.
3. Keep the old private key in cold storage for historic verification.
4. Update `.env` and restart.

## Service Keys (INTERNAL_SERVICE_KEY)
Shared by the server, the ledger and the Python services. They accept two during a change, so nothing has to stop:
`bun scripts/change-secret.ts service add`, restarts in a fixed order, then `service remove`. See
[Changing the service key](../../../README-DEPLOY.md#changing-the-service-key).

## Aadhaar Matching Key (AADHAAR_MATCH_KEY)
Do not change it once files have been read: the same number would no longer be found in old and new files. The first change
of the service key writes it by itself.
