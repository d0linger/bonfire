# Field-level change history

Open **Administration → Audit log**, search for an entity type or reference, and expand the event. The **Field changes** table shows the previous and new values. Amounts are integer euro cents. “Withheld” means a protected value changed. A dash represents an absent value. CSV exports append the entity type and the same structured changes. Actors and account subjects show the account: its display name with the sign-in name in brackets, or the sign-in name alone. Since migration 038 the audit stores a pseudonymous ID (`user#…`) for each account. Two kinds of identity keep their name: the account `leitung`, which installations set up before the first account's name could be chosen still have, and services and database roles such as `service/system` or `database/postgres`. Older rows may still hold a sign-in name, which the view maps to its ID in the same way. `System` and `Operator` are the exception: older releases wrote operational actors and accounts of that name alike, so the view shows such rows as `legacy/System` and `legacy/Operator`. An ID without an existing account is shown as the ID. You can filter by sign-in name, display name or ID. Write accounts see and export the audit of every workspace, fiscal year, fire brigade account and the wallet list; Read accounts only that of their granted workspaces, on the screen and in the export. Sign-ins, accounts and backups of the installation are visible to administrators.

## What the database records

Each audited row mutation produces a server timestamp, actor reference, workspace when applicable, action, entity type, object reference and field differences. For example, an expense correction from €40 to €50 can include the following fragment. All values in these examples are fictitious.

```json
{
  "At": "2026-08-07T19:45:12Z",
  "User": "leitung",
  "Action": "UPDATE",
  "EntityType": "entries",
  "Subject": "9a961d18-527b-441c-b305-fe890d7663f9",
  "Changes": {
    "data.Amount": {"old_value": 4000, "new_value": 5000},
    "data.Note": {"old_value": null, "new_value": "***REDACTED***"},
    "revision": {"old_value": 1, "new_value": 2}
  }
}
```

| User action | Previous evidence | Additional evidence with schema 38 |
|---|---|---|
| Rename a fiscal year from 2026 to 2027 | Formatted edit description | The year’s name change records the old and new four-digit labels. General free-text names are protected. |
| Correct a booking | Operation, revision, compensating journal and a semantic audit event | Field-by-field update on the booking. The amount is visible and the note is protected. |
| Create or remove a booking | Operation records, financial journal and removal evidence as applicable | Creation has an absent old value. Deletion has an absent new value. Both carry the object reference. |
| Edit a contact name or address | Operation outcome and current directory record | The changed fields are identified. Both personal values are withheld when one private value replaces another. |
| Change the closing date | Fiscal-year event with a formatted description | Previous and new dates on the year and its cashbook, within the same transaction. |
| Update several wallets | Batch request receipt and financial entries | Separate committed changes for the affected objects. An idempotent replay produces no second financial mutation. |

## Adding a workflow

The event editor previously built a free-text audit subject from both versions of the event name and dates. Its service now supplies the event ID. The existing dialog still submits the edit and expected previous version. The database produces the field comparison from the committed records.

```diff
-change := fmt.Sprintf("%s (%s – %s) → %s (%s – %s)", current.Name, current.Starts, current.Ends, next.Name, next.Starts, next.Ends)
-if err = audit(ctx, tx, in.Event, user, "Veranstaltung bearbeitet", change); err != nil {
+if err = audit(ctx, tx, in.Event, user, "Veranstaltung bearbeitet", in.Event); err != nil {
     return nil, err
 }
```

For example, moving the end date from September 19 to September 20 produces an `UPDATE` on `event_records` with an `ends` difference. A concurrent edit rejected by the existing revision check produces no committed change. A concurrent booking correction goes through the same trigger mechanism on `entries`.

Dialogs submit their normal business command. The server authenticates its actor, applies the write inside a transaction, and PostgreSQL derives the differences from the rows it actually changed. For a service that already uses a BONFIRE transaction-bound authentication helper, the business write requires no additional logging call. For a new transaction opened after authentication, call `setAuditActor(ctx, tx, verifiedUser)` before the first mutation. The setting expires at transaction end. Database maintenance without an application identity carries a database actor.

For a new table, classify its persistence and privacy requirements, register the row trigger in a migration, and extend the coverage test. Scope access using the owning workspace. Prefer opaque IDs to input labels, use a new public surrogate for secret-bearing keys, and add a clear value to the privacy policy only if its type and domain are safe. Unknown business fields are withheld. Technical and workflow-specific exclusions are listed in [the coverage inventory](AUDIT-COVERAGE.md).

## Release and recovery

For decisions with a recorded explanation, administrators can expand the corresponding event and open the explanation on demand. A successful read creates a separate audit event. Routine workspace refreshes, the audit list and its CSV omit the explanation, including for administrators. Decision explanations can contain private information and are retained separately in the database and its encrypted backups. Earlier decisions for which no explanation was preserved cannot be reconstructed.

Deploy the app, migration and backup worker together after taking a verified backup. Trigger records and their seals commit with the business transaction. An audit failure rolls back the database write. Backup schedules use a persistent delivery record because their authoritative storage is a separate volume.

Field comparisons begin when migration 038 is applied. The migration preserves existing seal verification and cannot reconstruct previously unrecorded values. Authorised business evidence, archived documents and backups retain their own access and retention requirements. New audit rows consume database and backup capacity; bulk imports and exports should be included in capacity planning. Treat pseudonymous actor references as protected data. Preserve independently retained checkpoints for verification across privileged maintenance and restores.

## Verification

- Run `./ops/test-transactions.ps1` for the PostgreSQL transaction suite. The change-audit tests inspect the enabled triggers and persisted values, replay a booking batch, exercise rollback and deliberate audit-write failure, and verify protected fields and linked entity references.
- Run `./ops/accept-online.ps1` for the isolated online installation, desktop and mobile browser layouts, permissions, audit export, seal verification and encrypted backup/restore. The November 29, 2026 run restored 190 entries, 208 operations and 1,660 audit rows from synthetic data.
- Run `npm test`, `npm run lint` and `go vet ./...` for the JavaScript unit suite and static checks.
