# Independent backup verification

Use the production Compose overlay when the operator backup procedure is ready. The app has no access to the privileged backup worker socket with this overlay. Local and S3 backup schedules continue. Treat the encrypted archive, archive encryption key, authenticator storage key and approval signing key as separate recovery inputs with separate custody.

## Manage backup schedules from the operator host

Use the same Compose files and project as the production stack to manage the worker from an authorized Docker session.

```sh
docker compose exec backup /app/bonfire operator-backup status
docker compose exec backup /app/bonfire operator-backup backup local
docker compose exec backup /app/bonfire operator-backup schedule local "0 2 * * *" 30
docker compose exec backup /app/bonfire operator-backup schedule local bookings steps
```

Use `s3` when the worker has an approved S3 destination. The first schedule runs at 02:00 in the configured worker timezone, with 30 days of local retention. The second one follows what is entered and keeps the archives in steps, as described in [the administration guide](VERWALTUNG-BACKUP.md#wann-gesichert-wird-und-was-bleibt). `bookings` stands in the place of the cron expression and `steps` in that of the days; either can be used without the other. Use your approved retention period. These commands cannot probe or promote an archive.

## Reset a password from the host

When somebody forgets the password, another administrator resets it under **Administration → Users**. If no administrator can sign in, the operator resets it at the server, in the same authorized Docker session:

```sh
docker compose exec backup /app/bonfire operator-account reset <sign-in name>
```

With another container interface, open a console in the container `backup` and run the part from `/app/bonfire` on. The command names the account, asks for its sign-in name once more and prints a one-time password. An unknown name lists the administrators instead.

- The password is valid for 30 minutes. It opens nothing but the choice of a new password and is void as soon as one is chosen. If it expires, run the command again.
- The reset ends every session of the account on every device and removes its passkeys, its authenticator and its recovery codes, so they are set up again afterwards. Where the account needs a second step at sign-in, it has 14 days for that again.
- The audit log records the reset under `service/operator`, without the password. Every account, also one that may only read, sees a notice on its overview for 14 days.
- The command only works on active accounts. An administrator reactivates a disabled one.

The command talks to the database itself, not to the backup worker, so it also works with `compose.operator-backups.yaml`. Whoever can run it has access to the database already. `BONFIRE_ADMIN_PASSWORD` only applies to the very first start of an empty installation; changing it later resets nothing.

## Restore an archive from the host

`operator-backup restore` verifies an archive and takes it over in one job. It is the restore for an operator with access to the host, also when no administrator can sign in. It is the only restore that admits the archive of another installation, so a rebuilt host can take over the backup of the installation it replaces. A browser cannot ask for it, and the worker refuses it while `BONFIRE_BACKUP_OPERATOR_ONLY` is set.

Restore in a maintenance window, also when administrators can still sign in: whatever is recorded between the archive and the switch stays in the displaced database and is missing from the restored one. Stop the app first, so nobody records anything, and start it again afterwards. If the erasure register lists contacts to erase again after this archive ([Datenschutz](DATENSCHUTZ.md#einen-kontakt-löschen)), run each chain below only up to its restore command (without the `&&` after it), repeat those erasures, and only then run the last line to start the app:

```sh
docker compose stop app &&
  docker compose exec backup /app/bonfire operator-backup restore local bonfire-<timestamp>-<id>.dump.enc RESTORE &&
  docker compose up -d --wait
```

With the production backup overlay (`compose.operator-backups.yaml`) the worker refuses every restore. Recreate it for the restore from the other Compose files only, keep the app stopped, and apply the overlay again afterwards:

```sh
docker compose -f compose.yaml -f compose.monitoring.yaml stop app &&
  docker compose -f compose.yaml -f compose.monitoring.yaml up -d --no-deps --force-recreate --wait backup &&
  docker compose -f compose.yaml -f compose.monitoring.yaml exec backup /app/bonfire operator-backup restore local bonfire-<timestamp>-<id>.dump.enc RESTORE &&
  docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.operator-backups.yaml up -d --wait
```

If the restore fails, the chain stops with the app stopped. Read `operator-backup status` and the worker's log before you start anything again.

The worker reports healthy only once it has migrated the database, so `--wait` fails while it cannot migrate the live one (its log says why). It still accepts a restore then, provided the live database can record the job: the worker writes an audit entry there before every job. Start it without `--wait` and restore as soon as it answers:

```sh
docker compose -f compose.yaml -f compose.monitoring.yaml stop app &&
  docker compose -f compose.yaml -f compose.monitoring.yaml up -d --no-deps --force-recreate backup &&
  timeout 120 sh -c 'until docker compose -f compose.yaml -f compose.monitoring.yaml exec -T backup /app/bonfire operator-backup status > /dev/null; do sleep 2; done' &&
  docker compose -f compose.yaml -f compose.monitoring.yaml exec backup /app/bonfire operator-backup restore local bonfire-<timestamp>-<id>.dump.enc RESTORE &&
  docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.operator-backups.yaml up -d --wait
```

If the worker does not answer within two minutes, the chain stops with the app stopped; `docker compose logs backup` says why it did not start. The worker retries the migration in the background; while an attempt runs it refuses the restore as another active job, and the chain stops before the last command. Run the restore command again and, once it has succeeded, the last command. After the restore, the next attempt migrates the restored database, the worker turns healthy and the last command starts the app.

If the live database cannot record the job either, the worker refuses the restore. Take the archive over into a new installation then, as described for a rebuilt host below.

Use `s3` for an archive in the configured bucket. The job decrypts the archive with the worker's key, restores it into a separate database, checks migrations and financial records against the manifest and upgrades an older schema. It then switches the databases as a restore from the browser does: all sessions end, the displaced database stays as `bf_rollback_…`, and the audit history of the restored database records the takeover by `service/operator`. The command waits until the job has finished, prints its result and exits with an error if the restore did not complete, so the next command never restarts the app or the worker while the restore runs. `status` lists the result under `recent` as well.

The worker uses no key that opens none of the archives on its `backups` volume, and refuses every restore meanwhile. If an archive from the bucket needs another key than the archives there, put that key in place and then these archives aside; [VERWALTUNG-BACKUP.md](VERWALTUNG-BACKUP.md) has both commands, and the first keeps the former key in the volume. The key put in place then seals all later backups.

On a rebuilt host, put the archive key and the authenticator key in place before the first start, so that neither is generated anew. Then start the installation, hand the archive to the worker and restore it:

```sh
docker compose run --rm --no-deps -T --entrypoint sh backup -c 'umask 077 && cat > /var/lib/bonfire-key/backup.key' < backup.key &&
  docker compose run --rm --no-deps -T --entrypoint sh app -c 'umask 077 && cat > /run/bonfire-totp/key' < totp.key &&
  docker compose up -d --wait &&
  docker compose stop app &&
  docker compose exec -T backup sh -c 'cat > /var/lib/bonfire-backup/bonfire-<timestamp>-<id>.dump.enc' < bonfire-<timestamp>-<id>.dump.enc &&
  docker compose exec backup /app/bonfire operator-backup restore local bonfire-<timestamp>-<id>.dump.enc RESTORE &&
  docker compose up -d --wait
```

The chain stops at the first failure. Above all, nothing starts before both keys are in place: the app would otherwise create a new authenticator key on its first start, and the restored second factors could not be read with it.

The files are written by the services' own user, which gives them the owner the services can read. A file copied in with `docker cp` belongs to root and stays unreadable for them.

Afterwards the records, the accounts and the installation identity are those of the archive, so sign in with an account from the archive. If the original host may still be running, stop it or cut it off before the replacement accepts writes: two installations with the same identity that both record would diverge. Before anyone issues a new numbered document on the replacement, reconcile the numbers the lost installation issued after the archive was made, from the sent PDFs and the paper register. BONFIRE keeps the number floors only of the database it replaces, and on a rebuilt host that database is empty, so nothing in the system knows those later numbers. Only restore an archive you trust: the worker's key opens it, and its content becomes the installation, whatever the installation held before. The command is bound to the host by the worker's socket, which only the app and the worker container mount. A process that reaches that socket still needs an archive that this worker's key opens and that already lies in the local volume or the bucket. `ops/accept-host-restore.ps1` exercises this path with synthetic records.

## Prepare a recovery authorization

Create one Ed25519 operator signing key on the authorized system. Keep its private part outside the application containers and the input directory.

```sh
openssl genpkey -algorithm Ed25519 -out operator-private.pem
openssl pkey -in operator-private.pem -pubout -out operator-public.pem
```

Use the recorded installation UUID and SHA-256 of the selected encrypted archive from a trusted backup record. Place an `authorization.json` file at the operator's private location containing `installation` and `sha256` string fields. The verifier checks the signature over the exact file bytes, the encrypted archive digest, and the installation ID inside the authenticated archive before PostgreSQL replay.

```sh
openssl pkeyutl -sign -inkey operator-private.pem -rawin -in authorization.json -out authorization.sig
```

Place `archive.dump.enc`, `archive.key`, `operator-public.pem`, `authorization.json`, and `authorization.sig` in a restricted directory readable by the recovery container UID. Select the expected public key from independent custody, alongside the signed authorization. Keep the private key elsewhere.

```powershell
./ops/rehearse-recovery.ps1 -InputDirectory <private-directory> -BackupImage <verified-backup-worker-image>
```

Run the script from the checkout of the release the image belongs to; earlier images need the working storage that their own `compose.recovery.yaml` mounts. The script creates a unique private Docker project, with no published database port and an internal network. It creates a separate PostgreSQL server and reports the verified archive fingerprint and recovered counts. It restores data with BONFIRE's runtime grants and leaves source-specific access grants for the operator to verify separately. Review the result before an independently authorized production switch. Production promotion is an operator maintenance action. Reconcile the financial totals and credential availability, record the recovery reference, and preserve a verified pre-switch backup. The command is for BONFIRE2 archives with installation identity. Rehearse older authorized backups separately with the matching tooling and an independently provisioned PostgreSQL server.

## Capture audit checkpoints

Configure a PostgreSQL client service on an independently managed host. Use a dedicated read-only database principal with access to `backup_installation` and `audit_chain_heads`, and certificate validation for a remote database. The checkpoint signer should be unavailable to the app and backup worker. Send the destination to operator-controlled append-only storage and have monitoring alert on missing checkpoints, decreasing positions, or changes to previously recorded digests. A production restore requires a reference linking the old and new checkpoints.

```powershell
./ops/export-audit-checkpoint.ps1 -PostgresService bonfire_audit -SignerKey <operator-signing-key> -Destination <append-only-directory> -RestoreReference <approved-reference>
```

The output contains the base64-encoded checkpoint and Ed25519 signature. The operator or independent monitoring system verifies the signature using the separately trusted public key. The application repository does not configure the receiving storage, retention locks, alert recipients or cloud IAM.

## Capacity, data and retention

Backups are encrypted while `pg_dump` writes them, and restores are decrypted while `pg_restore` reads them, so neither needs working storage for a plaintext dump. Plan the archive volume for the archives kept, one more, as the next one is written before expired ones are removed, and the 80 MiB a backup leaves free. Plan the PostgreSQL volume for a second copy of the database during a restore or a restore test. A backup looks at the free space of the archive volume while it grows and stops below those 80 MiB. That does not replace a quota: anything else that writes to the same disk can still fill it. Retain rollback databases according to the approved records policy and remove only reviewed copies after an independent backup and restore check. Protect the TOTP key separately and retain it for any encrypted database backup that still depends on it.

Configure proxy TLS, HSTS, S3 access, alert routing, and legal retention and access procedures in the actual installation. Document and verify them before a production release.

Before handling real data, set up these host safeguards. None of them changes the application:

- **Disk space.** Give the archive volume and the PostgreSQL data a filesystem quota or a separate volume, and have the host alert below 20 % free space (for example a daily `df` check run by a systemd timer). Remove reviewed `bf_rollback_*` databases as described above.
- **Audit checkpoints.** Run `export-audit-checkpoint.ps1` daily from the independent host described under [Capture audit checkpoints](#capture-audit-checkpoints), and alert when a checkpoint is missing.
- **Encryption at rest.** Put the Docker volumes on an encrypted disk (LUKS on the VM, or the hypervisor's disk encryption). The backup archives and the TOTP seeds are already encrypted by BONFIRE; the live database and attachments are not.
- **Personal data.** Retention periods, requests from data subjects and the erasure of a contact are described in [Datenschutz](DATENSCHUTZ.md).
