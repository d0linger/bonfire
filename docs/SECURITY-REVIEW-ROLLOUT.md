# Security and recovery release

## Operator-visible changes

- User creation, role and workspace access edits, account enable/disable, password reset and MFA reset require the acting administrator's current password and, when enabled, a fresh authenticator or recovery code. Session revocation remains available immediately. Legacy admin API callers can supply either Basic credentials through the standard verifier or fresh proof with their administrator session.
- The central sponsor picker remains available in events. A user with Write access can edit contacts originating in that workspace. An Admin can edit the central directory across workspaces.
- Reconcile each named card provider before closing an event or fiscal year. A closed event with a previously undetected terminal balance may block year close. Review its terminal entries and reopen it using the existing Admin workflow if correction is required. Old unnamed card records retain their previous treatment.
- The server generates new numbered PDFs and DOCX from stored financial data. Set the contact and address on the posting, or the linked sponsorship for a payment, and reload browser tabs after deployment. Numbered donation confirmations use the contact on the posting. Historical originals and their exact reprint bytes remain in the existing archive. If rendering fails, the transaction rolls back and no number is consumed.
- New event closing snapshots omit the central directory and binary document evidence. Existing originals, historical snapshots and attachments retain their own storage.
- The monitoring overlay scrapes `app:9091/metrics` on the Docker network. Restart or reload Prometheus if it still holds the previous scrape configuration. App port 8080 only serves the application and its health endpoint. The Docker deployment now includes the trusted Node renderer, and the image bases and supporting images have fixed digests.
- The production backup overlay disconnects the web application from the privileged worker. Local and S3 scheduled backups continue. Browser backup actions and same-cluster restore probes are unavailable with this overlay. Operators rehearse recovery with a signed authorization on a separate PostgreSQL cluster. Plaintext backup work uses a dedicated 512 MiB scratch mount. Size a dedicated encrypted volume before migrating larger archives.
- The migration service creates a key in the dedicated `totp-key` volume and encrypts existing TOTP seeds. Enrolled authenticator apps keep the same secret. In-progress plaintext enrollments expire and can be restarted. Preserve this volume independently of database backup media. A new app refuses to start if it cannot decrypt existing enrolled users. Keep the original key for retained archives until each archive is outside the recovery window.
- Migration 036 records provenance for newly carried shared-account opening balances. Closing checks that a source year remains closed and its balance revision matches. Reopening a source year can be blocked by a closed dependent year. Earlier records with unproven provenance retain their values and are not backfilled by inference.
- New card, payout, fee and cashback records require a provider. Issuance is limited to one original per request, and booking batches are capped at 256 operations. The browser backup upload compatibility mode requires a known size and has a 512 MiB default and 15-minute window. Operators can configure a supported upload ceiling with `BONFIRE_BACKUP_UPLOAD_MAX_BYTES`.
- Report downloads still use `manifest.json`. Evidence ZIP document paths now encode document IDs, and duplicate identities stop the export instead of overwriting a file. New period closures store financial evidence without copies of unrelated document files.

## Deployment checks

1. Confirm the existing worker has no restore or database switch in progress. Take an encrypted PostgreSQL backup and keep the release recovery artifacts and keys separately. Rehearse a verified archive on a separate PostgreSQL cluster. Use the independent procedure for BONFIRE2 archives with installation identity and the matching isolated tooling for an older archive. Safeguard any existing key volume, including the backup archive key.
2. Stop app writes in a maintenance window. Apply the approved release and the operator backup and monitoring overlays. Let `migrate` finish migration 036 and TOTP encryption before starting the app. Keep a tested copy of the prior release and a restore point from before the migration.
3. Confirm app health, sign-in, authenticator and recovery sign-ins, and the private metrics target. Retain the generated TOTP key under separate access control. Clients should reload cached tabs. Confirm a scheduled backup and the independent rehearsal timetable.
4. Reconcile each relevant cashbook against the installation's privately recorded totals and confirm a zero difference. Test new issuances and closing with synthetic data in a separate stack.

In PowerShell or a shell with the existing installation configuration loaded:

```sh
docker compose -f compose.yaml -f compose.monitoring.yaml -f compose.operator-backups.yaml up -d --build --wait
```

For signed release artifacts, use the attestation workflow, verify the approved commit and archive digest, load and tag the verified images according to the Compose configuration, then run Compose with `--no-build`. Configure the protected GitHub `release` environment before relying on its approval gate.

Rollback to an older binary requires the pre-upgrade database when TOTP enrollment ciphertext has been written. A binary-only rollback would affect configured MFA accounts. Follow the independent recovery runbook and retain the pre-upgrade PostgreSQL volume until reconciliation is complete.

Normal browser writes acknowledge the committed transaction before refreshing the workspace. The refresh for users who already have a workspace actor no longer takes the event's write lock. The response still includes the complete workspace. Cursor-based loading of entry metadata and separately fetching archived file bodies would reduce transfer size further.

## Audit remediation coverage

| Finding | Implementation and production verification |
|---|---|
| B01, B02 | The operator overlay removes the privileged backup socket from the app. Independently signed authorization binds the exact archive to its installation before PostgreSQL replay in a separate cluster. Rehearse recovery with the production key custody and archive size before rollout. |
| F01–F05 | Requests are decoded before the bookkeeping lock. Evidence fields are gated by record type. Legacy audit visibility and lifecycle descriptions are restricted, and new card entries require a settlement provider. Correct legacy unnamed terminal records only from source evidence. |
| F06, F10 | Plaintext uses capped scratch storage with the operator overlay. Compatibility uploads have a size and time budget. Set the backup and PostgreSQL disk quotas, free-space alerts and retained rollback lifecycle on the host. Review existing backup storage for plaintext left by older versions. |
| F07 | One original per request, two concurrent renderers per app process, a subprocess timeout and a transaction deadline bound issuance. Rendering still runs inside the transaction to keep document numbering atomic. Measure contention with the installation's expected document volume before changing reservation semantics. |
| F08, F09 | Migration 036 enables carry-forward revision checks. Existing authenticator seeds are encrypted in place using a separately held key. Rehearse archive recovery with the original key and document custody and rotation before upgrading. |
| F11–F14 | Cross-workspace resource locks are acquired before audit sealing, database conflicts return a retryable response, the Go dependency is updated, new closures exclude unrelated binary payloads, and exported evidence paths preserve distinct document identities. |
| G01–G03 | The repository supplies release attestation, an off-host checkpoint export, and operator procedures. Configure independent checkpoint custody and alert routing, protected release review, and the applicable data-rights and retention policies in the actual installation. |

## November 2026 audit follow-up

Operator-visible changes:

- Migration 046 defines once which audit rows name an account in their subject (`audit_subject_is_account`). The insert trigger and the audit feed and CSV both use it, so rows sealed before 038 no longer show raw logins. Migration 047 keeps subjects shaped like object references (only digits, or a UUID) out of that rule, so a decision or workspace reference is never pseudonymized because it happens to equal a login. New accounts and renamed sign-ins can no longer be only digits or UUID-shaped; existing accounts keep their names. `HEAD` on `/api/admin/audit/decision` returns 405 instead of recording a disclosure.
- Decision explanations are read only through the new database role `bonfire_disclosure`, which `migrate` creates. It may do nothing but call `disclose_decision_explanation`; the runtime role lost that right. Its password is derived from `BONFIRE_RUNTIME_PASSWORD`, so no new setting is needed, and it changes with it. The function itself checks a live administrator session and commits the disclosure receipt before the text leaves the database. Run `migrate` before starting the new app version.
- Migration 047 stops recording device heartbeats (`last_seen`) and replay positions (`last_seq`) as audit changes. Sealing and incident state are still recorded.
- A sign-in waiting for another sign-in of the same account no longer holds one of the eight password-check slots.
- Migration 045 moves incident reasons (`devices.incident`) and period-reopen reasons (`period_closures.reopened_reason`) left over from older releases into the protected decision store. Each reason becomes a new sealed decision by `legacy/System`, readable only through the audited disclosure, and the columns keep only a marker or NULL. Existing audit rows are not changed.
- Password reset, second-factor reset and account suspension now also delete the account's passkeys. Affected users register their passkeys again after signing in. The confirmation dialogs for these actions say so. "Revoke sessions" keeps passkeys. A passkey can no longer complete an administrator-forced password change; the temporary password is required. The user list shows each account's passkey count.
- Wrong authenticator or recovery codes are counted per account. From the tenth wrong code on, each wrong code locks the second factor: one minute for the 10th to 14th, two minutes for the 15th to 19th, doubling every five failures up to one hour. The count starts again after a day without wrong codes, and a correct code clears it. The lock applies across all sign-in paths and is recorded in the audit log as "Zweiter Faktor vorübergehend gesperrt". Someone who knows an account's password can therefore keep its second factor locked; reset the password if that happens.
- Sign-in limits use the client address. Behind a reverse proxy, set `BONFIRE_TRUSTED_PROXIES` to the proxy's address or CIDR as the app sees it (comma-separated). With the shipped Compose file and a proxy on the host, this is the gateway of the Compose network: `docker network inspect <project>_default --format '{{(index .IPAM.Config 0).Gateway}}'`. The app then uses the rightmost `X-Forwarded-For` entry that is not a trusted proxy. Without the setting, all clients behind the proxy share one limit, as before. Invalid entries stop the app at start.
- Limits now key on the submitted sign-in name for known and unknown names alike. Over-long passwords and invalid names are refused without an audit row.
- Requests without a live session are refused before they wait for the installation-wide write lock. Legacy Basic administrator calls to `/api/access` and `/api/users` verify the password and code before taking that lock. Under the lock the account must still have the same password and account revision, so a password, second-factor or status change made while the call waited makes it fail with 401.
- New accounts and renamed sign-ins cannot use `System`, `Operator` or `leitung`. `/api/manage` reprints refuse an explanation text.
- Downloaded supporting documents always end in `.pdf`, `.jpg` or `.png` according to their detected type. New attachment names are limited to 255 bytes.
- `pg_dump` and `pg_restore` in the backup worker use the TLS mode that pgx resolves for the worker's own connection instead of always using `prefer`. The backup worker's `DATABASE_URL` may only set `host`, `port`, `user`, `password`, `dbname`, `sslmode`, `application_name`, `connect_timeout`, `statement_timeout` and `lock_timeout`; pgx itself enforces this list. Name certificate files with `PGSSLROOTCERT`, `PGSSLCERT` and `PGSSLKEY` (otherwise the files in `~/.postgresql`, or `%APPDATA%\postgresql` on Windows, apply, as in pgx). **Upgrade check:** if the backup worker's `DATABASE_URL` contains `sslrootcert`, `sslcert`, `sslkey` or any other setting, move it into these variables first, otherwise the worker does not start. pgx confirms at start and before each run that the tools get the root certificate the worker's connection trusts. Without a named root, `verify-full` uses the system roots; `verify-ca`, or a system store redirected with `SSL_CERT_FILE` or `SSL_CERT_DIR`, needs `PGSSLROOTCERT`. A `DATABASE_URL` with several hosts, connection services, key passphrases and other libpq TLS options stop the worker. `BONFIRE_BACKUP_PGSSLMODE` can only make the mode stricter (`require` with a named root counts as `verify-ca`). Every certificate input reaches libpq explicitly, which needs libpq 16 or later; the backup image ships `postgresql18-client`.
- Migrations 040 to 044 run on deploy. Operational audit actors move to `service/system` and `service/operator`; older rows by `System` and `Operator` are shown as `legacy/System` and `legacy/Operator`. The runtime role can no longer read decision explanations directly. Administrators still open them through the audited detail view. Migration 044 adds the second-factor failure counter.

Verify a downloaded release artifact against the approved commit before loading it. Replace `<commit>` with the full SHA approved for release:

```sh
gh attestation verify image.tar   --repo d0linger/bonfire   --signer-workflow d0linger/bonfire/.github/workflows/release-candidate.yml   --source-ref refs/heads/main   --source-digest <commit>   --deny-self-hosted-runners
gh attestation verify image.tar   --repo d0linger/bonfire   --signer-workflow d0linger/bonfire/.github/workflows/release-candidate.yml   --source-ref refs/heads/main   --source-digest <commit>   --predicate-type https://cyclonedx.org/bom
```

Also compare the image label `org.opencontainers.image.revision` with the same commit after `docker load`.

## Local verification

Go vet and the PostgreSQL transaction suite passed. The JavaScript build, lint, 29 domain tests, script and service-worker smoke check, and document pagination check passed. Disposable browser and Docker runs covered desktop and mobile layouts, account security, all eleven PDF and DOCX profiles, encrypted local and S3-compatible backups, and isolated restore. The production backup overlay was tested for a healthy app, an absent worker socket on the app, a saved operator schedule and an encrypted local backup. The separately signed recovery rehearsal replayed a synthetic financial record on an independent PostgreSQL server. Production data reconciliation and the hosted release attestation remain deployment checks.

The combined local Go coverage was 80.61% (4,503 of 5,586 Linux-build statements). The repository coverage gate passed after matching Windows Go test results to the Linux Docker build's source blocks and counting the Linux disk-check implementation from its own profile. Local lint also accepted the release workflow.

[Independent recovery and audit checkpoint setup](OPERATOR-RECOVERY.md)
