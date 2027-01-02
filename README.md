<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero-dark.svg">
    <img src="docs/readme/hero-light.svg" width="100%" alt="BONFIRE: cashbook, events, cash wallets, donations and sponsorships for a volunteer fire brigade. Beside it, the book balance and the net results of three events, with invented demo figures.">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/d0linger/bonfire/actions/workflows/test.yml"><img src="https://github.com/d0linger/bonfire/actions/workflows/test.yml/badge.svg?branch=dev" alt="CI"></a>
  <img src="https://img.shields.io/badge/Go-1.27.5-00ADD8?logo=go&logoColor=white" alt="Go 1.27.5">
  <img src="https://img.shields.io/badge/PostgreSQL-18-336791?logo=postgresql&logoColor=white" alt="PostgreSQL 18">
  <img src="https://img.shields.io/badge/UI-English%20%2F%20German-b91c24" alt="UI in English and German">
</p>

**BONFIRE** is a self-hosted finance ledger for a volunteer fire brigade. Two
cashiers keep the general cashbook and the books of every event (the summer
fete, the open day, the autumn hike) with their income and expenses, cash
wallets at the bars, donations and sponsorships. It is an installable web app
with a Go server and PostgreSQL.

> **Status:** development and acceptance testing are in progress. The app needs a
> reachable BONFIRE server; offline capture, device queues and offline receipt
> issuance are deferred pending a new specification. See the
> [acceptance matrix](docs/AKZEPTANZ.csv), the
> [implementation register](docs/IMPLEMENTIERUNGSSTATUS.csv) and the
> [offline backlog](docs/offline-backlog.md).

## See it

> Screenshots from a disposable installation with invented records, in English
> and following your GitHub theme. The interface opens in German; the language
> button next to the light/dark switch changes it.

<p align="center"><b>Financial overview</b>: book balance, income, net receipts and the next steps for the fiscal year</p>
<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/overview-dark.png"><img alt="Financial overview with book balance, income, net receipts, account balances, next steps and recent transactions" src="docs/readme/overview-light.png" width="760"></picture></p>

<p align="center"><b>Cashbook</b>: the workspace balance above the journal, with search, filters and totals of the entries shown</p>
<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/cashbook-dark.png"><img alt="Cashbook with book balance, search, filters, totals and entries with payment method" src="docs/readme/cashbook-light.png" width="760"></picture></p>

<table>
<tr>
<td align="center"><b>Events</b></td>
<td align="center"><b>Cashbook on a phone</b></td>
</tr>
<tr>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/events-dark.png"><img alt="Events of the fiscal year with income, expenses and net result" src="docs/readme/events-light.png" width="540"></picture></td>
<td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/cashbook-mobile-dark.png"><img alt="Cashbook on a phone with the book balance and the totals of the entries shown" src="docs/readme/cashbook-mobile-light.png" width="200"></picture></td>
</tr>
</table>

## Cash wallets at an event

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/wallets-dark.svg">
    <img src="docs/readme/wallets-light.svg" width="100%" alt="Four steps: wallet list, opening count, top-ups, event settlement. Every settlement line shows its sources and the cashbook holds each actual receipt once.">
  </picture>
</p>

- Keep reusable physical wallets in **Administration → Wallet list**. Either
  cashier can select several under **Events → [event] → Wallets → Add from wallet
  list**. A wallet can have a usual bar and a suggested float, entered as a total
  or by denomination. Later changes to the list preserve existing event records.
- Record the actual opening cash separately for each event. Count by amount or
  tap coins and notes (**+1**, **+2**, **+5**, **+10** per denomination); the
  denomination mix is stored with the count.
- To give several wallets the same cash, open **Wallets → Bulk wallet entry**,
  choose an opening count or a change top-up, select the receiving wallets and
  enter the amount **per wallet**. Five €10 notes for each of four wallets means
  €50 per wallet and €200 in total; for a top-up, choose where the €200 comes
  from. These internal transfers leave event income and expenses unchanged.
- Group wallets by bar, replenish change, skim, count in between, and settle each
  wallet or the pooled balance. When the cash is counted together at the end,
  one closing count posts a single total.
- Pay cash out to a guest against the card terminal's clearing account, and
  record the provider's later payout and fee separately.
- The **event settlement** brings the counts together with presales, paid claims,
  donations and costs. Every result line shows its sources, and the treasury
  journal contains each actual receipt once.

## What's inside

**Cashbook and fiscal years**

- Fiscal years with any start and end date, shorter or longer than twelve
  months, never overlapping. Each has a general cashbook; choose the year in the
  sidebar. A year that starts the day after the previous one ends keeps its
  general cashbook as before: with or without account assignment, and with the
  same active fire-brigade accounts.
- Income, expenses, donors, invoice issuers and purchasing notes. Internal
  transfers move balances between accounts without changing profit.
- Fire-brigade accounts (petty cash, bank and savings) mapped to each workspace,
  with an account reconciliation against a cash count or bank statement. The
  confirmed balances of the previous year can become the new opening balances.
  A general cashbook kept without account assignment lists its accounts as
  documented balances: once recorded, they must add up to the cashbook's
  opening and observed balance at the year-end closing. Cashbooks that share a
  documented account are checked together against their combined balance,
  others each on their own. Money a workspace with account assignment holds on
  such an account counts with that workspace's opening and observed balance.
  Carrying the cashbook's opening balance from the closed previous year also
  carries each documented account's confirmed closing balance as its opening;
  an opening already recorded stays.
- Search by text, amount and date, filters with live totals, a detail panel showing each booking's
  source and supporting documents, and corrections that require a reason.
- Filters by period, business partner, amount and more. The address carries them,
  so a link opens the same list; the search and typed names stay in the tab, where
  a reload brings them back. Those used often are saved under a name.
- Incoming invoices with their due date, paid by scanning a payment code with the
  banking app. BONFIRE points out an IBAN other than the one paid last, and moves
  no money itself.
- Rows for a spreadsheet: copy the bookings a list shows, or save them as an Excel
  file. The yearly report comes as an Excel file too, with its sums as formulas
  and lines for the auditors.
- A cash check for a cashbook kept without account assignment: enter what each
  account holds today, and the overview shows whether it matches the book balance.
- Receipts photographed now and booked later: a phone takes one after the other,
  each saved at once, and any device books them, one by one beside the form.
- Receipt slips to print, two to a sheet or each with its receipt below it.
- Delete a booking together with its receipts. Undo takes it back for 20 seconds;
  later it can be entered again from the list of deleted bookings.

**Events, claims and closing**

- Events per fiscal year with their own payments and costs, sponsorship claims,
  partial payments, private advances and reimbursements, and donations received
  on site. **Copy event** takes the structure of last year's fete into the new
  fiscal year.
- Closing an event checks opening and actual balances, wallet settlements, open
  private advances and sponsorship claims, and outstanding conflicts. Closing the
  fiscal year also locks the general cashbook; reopening needs a reason, and both
  appear in the audit log.
- The cash audit on record: who audited the books and with what result, a
  protocol to sign, and every booking changed, deleted or added since.

**Contacts and documents**

- A central contact directory for sponsors, donors and invoice issuers. Each has a
  page with what was pledged, paid, donated or billed in all years and events, and
  what is still open.
- Receipts open above their booking, a PDF in the installed phone app too.
- Outgoing invoices, payment confirmations and donation receipts straight from a
  booking. Once issued, the same button opens the archived original as PDF or
  DOCX.
- A documents page that asks what to create, shows the choices for that
  document with a preview beside them, and lists the issued originals with
  search, reprint, correction and a note of how and when each was sent. The
  invoices of several sponsors are issued in one run and come as one PDF.
  Numbered originals, working copies and reprints serve different purposes.
- A templates page for administrators: eleven templates, one at a time, with a
  draft while editing, a preview with sample data and an approval that puts the
  new version into use. The guest price list prints on A4 or Letter.

**Accounts, audit and operations**

- Roles **Admin**, **Write**, **Read** and **Audit**; Read is granted per
  workspace, Audit per fiscal year, and Admin and Write keep the books of every
  workspace. Two cashiers can work at the same time with separate accounts and
  sessions.
- The cash auditors read with an account of their own, which can end on a day.
  They ask about a booking, and the answer stands beside it.
- Password, authenticator app with recovery codes, passkeys and session
  management for every account.
- An audit log with a [field-level change history](docs/change-audit.md) that
  withholds protected values.
- Encrypted local or S3-compatible backups, at fixed times or 15 minutes after the
  last booking. Older ones can be kept in steps, up to one per year for eight
  years. Restore probes run in a separate database, and a system status page shows
  real runtime, database and backup data.

**Language and look**

- German by default. The language button switches to English and the browser
  remembers the choice; names, descriptions and generated documents stay as
  written.
- Light and dark mode, following the operating system until you choose.
- IBM Plex Sans (SIL Open Font License 1.1) and all other assets are bundled
  locally; no font or script loads from another host. The design follows the
  preview described in the [design comparison](docs/DESIGNABGLEICH.md).

## Quick start with Docker Compose

Install Docker Engine 25.0 or newer with Compose, and PowerShell 7.4 or newer. An older engine cannot build the images: their health checks set a start interval. From the repository root:

```powershell
./ops/init.ps1
docker compose up -d --build --wait
```

Open [localhost:8137](http://localhost:8137) and sign in as `admin` with the
generated `BONFIRE_ADMIN_PASSWORD` from the local `.env` file. A first start
creates that account; `BONFIRE_ADMIN_USERNAME` gives it another name, and an
installation set up before the name could be chosen keeps `leitung`. The backup
worker migrates the database when it starts, and the app waits until it
reports healthy; the HTTP service uses the separate `bonfire_runtime` role. On
an existing installation, keep the original credentials and volumes; an older
installation keeps the stopped container of the former `migrate` service until
`docker compose up -d --wait --remove-orphans` removes it. Pass the same `-f`
files the installation runs with, or Compose also removes the containers of
overlays such as monitoring.

First steps:

1. Use **Manage fiscal years** in the sidebar (on phones under **More**) to
   create a fiscal year, then select it.
2. Open **Cashbook** and enter an opening balance.
3. Open the booking dialog, record income or an expense and check the posted
   amount.
4. To book against an event instead, open **Events**, select the event and use
   **Payments and costs**.

## Configuration and access

The Compose file binds the app to loopback by default. Use a secure origin to
install it on other devices and for passkeys, and set `BONFIRE_WEBAUTHN_ORIGIN` to
the externally visible origin before anyone enrolls a passkey. Behind a reverse
proxy, set `BONFIRE_TRUSTED_PROXIES` to the proxy's address or CIDR as the app
sees it, so sign-in limits apply per client instead of to everyone behind the
proxy; the [rollout notes](docs/SECURITY-REVIEW-ROLLOUT.md) explain how to find
it.

| Role | Access |
| --- | --- |
| **Admin** | Everything Write can do, plus users and grants, backups, system status, the audit integrity check and the protected reasons of decisions. |
| **Write** | Keeps the books of every cashbook and event: posts, creates, edits and deletes fiscal years and events, manages fire brigade accounts and templates, approves prices, imports and periods, resolves conflicts and device incidents, closes and reopens. Sees donor reporting data and the audit of every workspace, but not the sign-ins, accounts and backups of the installation. |
| **Read** | Sees the data and audit of the workspaces granted to it. Postings, edits and closing approvals are blocked. |
| **Audit** | For the cash auditors. Reads as Read does, with the cashbook of a fiscal year also each of its events, the reports and the history of every booking, and asks questions about bookings, which whoever keeps the books answers. |

Admin and Write are not separated between posting and approving; where a
four-eyes rule is needed, arrange it outside the application.

Every role manages its own password, authenticator, recovery codes, passkeys and
sessions under **Account and security**.

An administrator sets how long a sign-in lasts under **Administration → Users →
Sign-in policy**: 30 minutes (the default), 1, 2, 4, 8 or 12 hours. The change
asks for their password, and a code where they use a second factor, and the
audit log shows "Session duration changed". It applies to sign-ins from then
on; open sessions keep their end. The end is fixed at sign-in: working in
BONFIRE does not extend a session.

There an administrator also chooses who confirms the password with a second
step, a passkey or a code from an authenticator app: whoever wants to (the
default), administrators, everyone who books, or the accounts ticked in a list.
One that has none yet is led to where it sets one up at its next sign-in and can
put it off for 14 days.

During a connection failure, keep the form open. If a save was submitted and its
response was lost, reload the server state through the dialog and check the entry
before entering it again: a missing confirmation leaves the result uncertain.

## Backup, updates and monitoring

Use **Administration → Backup** for schedules, local and S3-compatible
destinations and restore probes. Keep recovery keys separate from the archives.
`ops/backup.ps1` is a legacy development tool that writes an unencrypted dump.
The [operator guide](docs/BETRIEB.md#installation-aktualisierung-und-sicherung)
(German) lists the update steps: back up and probe the restore, start the new
version, then compare the server and page release under **Administration →
System status**. Never remove data volumes during an upgrade.

Several variables have new names. `./ops/init.ps1` carries an existing `.env`
over and keeps its values. Where they are set another way, or the file computes
one of them from another, rename them before the upgrade:

| Before | Now |
| --- | --- |
| `BONFIRE_DB_PASSWORD` (database owner) | `BONFIRE_DB_OWNER_PASSWORD` |
| `BONFIRE_RUNTIME_PASSWORD` | `BONFIRE_DB_PASSWORD` |
| `BONFIRE_PASSKEY_ORIGIN` | `BONFIRE_WEBAUTHN_ORIGIN` |
| `BONFIRE_PORT` | `BONFIRE_HTTP_PORT` |
| `BONFIRE_TZ` | `BONFIRE_TIMEZONE` |
| `BONFIRE_S3_USE_HTTP=true` | `BONFIRE_S3_USE_SSL=false` |

Rename the two passwords together. Compose does not start without
`BONFIRE_DB_OWNER_PASSWORD`, and the backup worker refuses a
`BONFIRE_DB_PASSWORD` that still holds the owner's password. A value left under
one of the other old names is ignored: passkeys then expect
`http://localhost:8137`, the port and the time zone fall back to their
defaults, and an S3 connection uses TLS.

The system status view shows actual runtime, database and backup information.
Use the images' health checks and the monitoring configuration for deployment
diagnostics.

At start, the app and the backup worker check their settings and stop with a
line naming each wrong value, such as a `BONFIRE_WEBAUTHN_ORIGIN` with a path or
an IP address, or S3 settings given only in part. Both write their log as JSON
lines. When the interface reports a server error, it adds a reference:
`docker compose logs app | grep <reference>` finds the request's line.

| Guide | Covers |
| --- | --- |
| [Operations](docs/BETRIEB.md) | Roles, backup checks and day-to-day operation |
| [Backup and restore](docs/VERWALTUNG-BACKUP.md) | Encryption, key custody and S3 |
| [Audit and monitoring](docs/VERWALTUNG-AUDIT.md) | Filters, permissions and integrity checks |
| [Sign-in picture](docs/VERWALTUNG-ANMELDEBILD.md) | The public picture behind the sign-in card |
| [Independent backup verification](docs/OPERATOR-RECOVERY.md) | Operator backups and separate custody of recovery keys |
| [Datenschutz](docs/DATENSCHUTZ.md) | Retention periods, data subject requests and erasure of a contact |

Most operator guides are in German, as is the
[detailed German README](README.de.md).

## Architecture and development

The browser sends authenticated requests to a Go service that uses pgx and
PostgreSQL. The web build bundles local assets and the PDF/DOCX renderers. A
separate backup worker runs the PostgreSQL client tools and, when it starts,
the database migrations; the app starts only after them.

```sh
npm ci
npx playwright install chromium
make lint
make test
npm run build
make test-integration
```

Use the Go toolchain from `go.mod`, Node.js 26 (`.nvmrc`), PowerShell and Docker. The
integration suite provisions and removes its own disposable stack.

| Folder | Contents |
|---|---|
| `server/` | Go service, backup worker and operator command |
| `migrations/` | SQL schema steps, which the service embeds and applies in order |
| `web/` | Browser application, styles and document renderers |
| `tests/` | Browser, API and domain tests and the vectors shared with the Go tests |
| `ops/` | Setup, acceptance, backup, recovery and coverage scripts |
| `docs/` | Operator and administrator guides, README images in `docs/readme/` |

`compose.yaml` starts the local stack; the other `compose.*.yaml` files are its
overlays for monitoring, operator-only backups and recovery rehearsals.
[Test strategy](docs/testing.md) · [Reference comparison](docs/reference-reuse.md)

## CI and releases

| Workflow | What it does |
| --- | --- |
| **BONFIRE CI** | Online acceptance against a disposable stack, Go and browser-domain coverage, recovery, analysis, browser and container checks; a final job aggregates the required results |
| **Browser checks** | Accessibility and CSP checks per browser engine |
| **Security checks** | Dependency review, govulncheck and npm audit, Gitleaks secret scanning |
| **Source analysis** | CodeQL, gosec with SARIF, unreachable Go functions, GitHub Actions lint |
| **Container inspection** | Image scans with commit-linked software bills of materials |
| **Extended acceptance** | Upgrade checks and fuzzing, also on a schedule |
| **Attested release images** | Release images with attestations; releasing requires separate authorisation |

Physical printing and real-device acceptance are tracked separately.

## License

The repository has no project license file yet. Third-party components keep
their own licenses; the build collects the notices of every bundled package in
`third-party-notices.txt`, served with the application. [Issues](https://github.com/d0linger/bonfire/issues) ·
[Releases](https://github.com/d0linger/bonfire/releases)
