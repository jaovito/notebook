# Backup and restore

Run `bun run backup:drill` with the Compose database running, Docker, GnuPG 2 and Bun on the host. The drill creates disposable databases and OpenPGP keys. It rewraps data encryption keys, checks the signing identity, restores an annotated PDF and its original bytes, renders a fresh PNG, checks active account lockouts and verifies that previous access credentials are unusable.

## Create a snapshot

Use three full OpenPGP fingerprints. The backup host needs the signing private key and the two recipient public keys. Keep the two decryption keys separately guarded. Make the signer available through your local GnuPG agent before unattended backups.

```sh
export NOTEBOOK_BACKUP_SIGNER='SIGNING_FINGERPRINT'
export NOTEBOOK_BACKUP_DATA_RECIPIENT='DATA_FINGERPRINT'
export NOTEBOOK_BACKUP_KEY_RECIPIENT='KEY_PACKET_FINGERPRINT'
export NOTEBOOK_BACKUP_DATA_DIR=/Volumes/NotebookData/backups
export NOTEBOOK_BACKUP_KEY_DIR=/Volumes/NotebookKeys/backups
bun run backup:create
```

Replace the fingerprint placeholders before running the commands. The CLI prints the two encrypted file paths. The custom-format database dump includes PDF originals, revisions, previews, jobs, grants and the migration ledger. The separately encrypted, signed key packet contains the keyring, format version, timestamp and SHA-256 of the encrypted dump. The Compose defaults read the keyring from the API volume and invoke the database container's PostgreSQL tools.

For a host installation set `NOTEBOOK_PG_TOOLS=host`, `MIGRATION_DATABASE_URL` and `NOTEBOOK_KEYRING_FILE`. Use a matching PostgreSQL client major version and an administrative role with database creation privileges. Schedule daily backups, retain seven daily and four weekly snapshots, and copy both sets to their separate off-host destinations. Repeat the drill after schema or key changes.

## Restore and promote

On an isolated host, import the pinned signer's public key and both recipient decryption keys. Start the database with its `notebook_app` role provisioned. Set `NOTEBOOK_BACKUP_SIGNER`, `NOTEBOOK_BACKUP_ARCHIVE`, `NOTEBOOK_BACKUP_PACKET` and a private `NOTEBOOK_RESTORE_DIR` outside the repository. Run `bun run backup:restore`. Allow temporary disk space for a copy of the encrypted dump and the restored database.

The CLI verifies the signature and digest before restoring into a new database, applies pending migrations and rotates owner access. It retains attempt counters and active account lockouts, clears leases from old processes, increments authentication epochs, replaces the authenticator and recovery codes, and revokes sessions, MFA/reset challenges and application grants. Successful output identifies the new database and a private directory holding `keys.json` and `enrollment.json`.

Keep traffic closed while testing the restored application against the new database and keyring. Enroll the new authenticator and store the recovery codes offline. Revoke previous OAuth refresh-token families at the external issuer before issuing any new grants. Verify a PDF, its annotations and the preview queue from a fresh client. Point the API at the verified database and keyring, then reopen traffic. Measure the recovery time and age of the snapshot against the four-hour recovery and 24-hour data-loss targets.
