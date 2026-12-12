# Test strategy

Run tests with synthetic fixtures, PostgreSQL, Docker Compose, PowerShell 7.4 or newer, Node.js 24 (as `.nvmrc` names it) and the Go version from go.mod. On Linux, Make provides the entry points below. On Windows, run the corresponding commands from the Makefile directly.

The Compose acceptance commands create a disposable database and set `BONFIRE_DISPOSABLE_TEST=1` for their child processes. To run individual authenticated tests, set that flag and point `BONFIRE_URL` at the disposable stack's random loopback port. Port 8137 is reserved for the working installation.

| Command | Scope |
| --- | --- |
| ./ops/check.ps1 | On Windows, Linux and macOS: every check of the static, unit and audit jobs in CI, with the tool versions CI uses from ops/tools.json: gofmt, go vet, staticcheck, ESLint, Go and Node unit tests, layout limits, gosec, deadcode, govulncheck, npm audit, Gitleaks when installed, and the build. `-Online` adds the acceptance suite, the transaction tests and the mutation tests; `-Only gosec,deadcode` runs the named checks. Every check runs, and the summary names those that failed. |
| make lint | Go formatting, go vet, staticcheck and ESLint's recommended rules for browser code, Node scripts and tests. |
| make test | Go race detection and statement coverage, then the Node unit tests. The race detector requires a C compiler. |
| make test-finance | Financial invariants and independently derived amounts. Go and JavaScript both consume tests/cash-vectors.json. |
| make test-integration | A fresh PostgreSQL/Compose stack exercises the HTTP API, Chromium workflows, year boundaries, roles, audit and encrypted restoration. |
| make test-connectivity, make test-e2e, make test-restore | These run the shared isolated integration suite. tests/year-workplace.mjs drops a real response after the transaction commits. tests/online-api.mjs retries the same posting five times in parallel. |
| make test-documents | Browser-based exchange and Word rendering. The Word test requires a running local server, selected with BONFIRE_URL. |
| make test-security | govulncheck and npm lockfile audit. |
| make check | Local lint, tests, integration and dependency checks. |

Run npm ci, install Chromium with npx playwright install chromium and initialize local configuration using ./ops/init.ps1 before integration testing. A failing suite reports its name. With `BONFIRE_TRACE_DIR` set to a folder, every browser suite records a Playwright trace and a screenshot of each page; a suite that passes removes its files again, so the folder keeps only failures. Open one with `npx playwright show-trace <file>`. CI sets the folder and keeps it as the `browser-traces` artifact when a run fails. The script removes its own disposable volumes. Keep generated keys and archives outside Git.

The acceptance workflow instruments migrations, the online server, and the backup worker during the browser and encrypted S3 restore suites. It combines those profiles with Go unit and PostgreSQL integration tests for the same source blocks. The required job enforces at least 80% of application statements before rounding and 90% for each of eleven core finance functions. Physical printing and testing on actual mobile devices require separate evidence.

Install Node.js dependencies with `npm ci`, then run `./ops/test-transactions.ps1` with Docker, Go and PowerShell 7 to exercise database interruption and retry locally. It builds the production document renderer, starts a separate PostgreSQL server, applies the real migrations and grants, then removes its container and volume. The tests interrupt individual database statements during financial and account operations, compare persisted state after rollback, and verify that retrying completes the requested change exactly once.

## GitHub checks

The pull request gate waits for online acceptance, coverage collection, source analysis, browser checks, container inspection, dependency and secret checks, and extended recovery. For a push to `main`, the same run publishes the release images to the container registry once that gate has passed. A manual run of the CI workflow publishes nothing; to publish the current `main` by hand, run the **Attested release images** workflow on `main`, which first requires that the CI workflow's own run for the push of that commit to `main` passed the gate job. A check of the same name from another workflow or app does not count. The `unit-coverage` artifact contains the standalone Go unit report and browser-domain LCOV. The `integration-coverage` artifact includes both the Compose-only profile and the combined profile used by the 80% gate.

CodeQL analyzes Go, JavaScript and Python. Each language supplies a SARIF report and the required job checks it for findings. The source workflow also runs gosec with SARIF upload, deadcode, staticcheck, actionlint and zizmor. `server/staticcheck.conf` leaves out two style checks: refusals are the sentences the interface shows, and status codes stand as numbers. The versions of gosec, deadcode, staticcheck, govulncheck and Gitleaks are kept in `ops/tools.json`, which the workflows and `ops/check.ps1` read. Dependabot does not see them there; check them for new releases when the monthly Dependabot updates arrive. Chromium, Firefox and WebKit exercise login, session persistence, CSP response headers and axe accessibility checks on sign-in, workspace, password change and expanded audit events in desktop light and mobile dark views over TLS. Each container image has its own Trivy scan and CycloneDX SBOM. Dependency Review evaluates PR changes, govulncheck and npm audit inspect dependencies, and Gitleaks checks Git history. Weekly runs on the default branch repeat source analysis, image and dependency scans, fuzz tests and recovery tests against newer advisory data. Extended recovery also runs `ops/accept-host-restore.ps1`: an installation is removed, and a new one with new passwords takes over its archive from the host.

Run `python ops/test-mutations.py` from a committed checkout to verify fault detection. It exports tracked files into a disposable directory, perturbs a denomination sum, removes the coverage prerequisite, then builds a separate Compose installation with duplicate-reference detection removed. Each case must fail its designated assertion. The regular acceptance suite also exercises the duplicate test against the unchanged application.


The online acceptance suite signs in two distinct cashier accounts and submits competing updates to the same contact and wallet count. It requires a single accepted revision and a visible conflict for the other cashier. Independent equal-value transactions must both survive. Concurrent attempts to issue the same invoice must produce one original under the issuing cashier's reserved number.

Donation reporting runs through the online session API with synthetic donors. The test checks the reporting period, restricted access, exclusion of anonymous or incomplete records, the SHA-256 of the issued export, and preservation of the original following a correction. Transmission and acknowledgment are simulated status entries.

### Historical journal review

Enter the year printed on the source when reviewing a historical workbook. Compare its opening date and closing date with the selected fiscal year. The preview excludes municipal budget worksheets and columns. A municipality named as the counterparty of a cashbook transaction remains visible. The browser regression in `tests/documents.mjs` covers this case using a fictional counterparty and a separate budget column.
In the review dialog, select a source row to populate the supported booking type and date. Verify both values before submitting. Selecting a different row refreshes both fields. A missing date or unrecognized type requires manual input.

## Interface language

The interface is written in English and shown in German by default. `web/i18n.js` replaces interface wording where it reaches the page, using `web/i18n-de.json`. Stored values, exports and generated documents are not translated. Descriptions, names and notes carry `translate="no"` and stay as written. Where a text comes from decides this, not what it says: `own` in `web/workplace.js` marks the user's wording, `described` lets through only the description the application itself writes for that kind of record (such as "Opening count" on a count), and `named` only the general cashbook's name. List entries follow the same rule: an `<option>` that holds a name carries `translate="no"`, and `data-wording="lead"` marks an entry such as "Wallet · Nord" whose first statement alone is interface wording. A name inside a sentence, a dialog title or an attribute cannot carry markup. There `verbatim` in `web/i18n.js` frames it with two invisible characters, and `describedText` and `namedText` make the same decisions as `described` and `named` for plain text. The translator keeps the framed part as written, places it where the German wording wants it and removes the frame in either language, so "Move to Cash" reads "Nach Cash verschieben". The language button in the top bar switches between German and English and keeps the choice in the browser.

`tests/i18n.test.mjs` derives every interface text and server message from the sources with `ops/i18n-catalogue.mjs` and fails when one has no German wording. Add the wording to `web/i18n-de.json`, or list a string that is never shown in `ops/i18n-internal.json`. `tests/language.mjs` checks the German default, switching in place, the stored choice and the phone layout, and that no name frame stays in a text or an attribute of the page. The other browser suites import their browsers from `tests/english-browser.mjs`, which pins them to the English source wording.

To find wording that only appears at run time, set `BONFIRE_TEXT_AUDIT` to a file path before a browser run and then run `node ops/i18n-catalogue.mjs --untranslated <file>`. The list also contains names and other data from the test fixtures.

## Cashbook and event settlement review

To settle counted takings, first check whether the general cashbook already contains the receipt. In the event wallet settlement, select that receipt and assign the portion covered by the count. Post only the outstanding amount. The event result includes its assigned receipts. The treasury journal contains each actual receipt once. A return after the closing count changes the cash still held. The original closing observation remains available.

The cashbook shows the book balance of the whole workspace above the journal. Search and further filters change the list and the totals of the entries shown together. Remove a filter marker to widen the list again. Receivables, transfers and other entries without an effect on the totals appear muted. `tests/journal-view.mjs` checks these totals against stored records, the sort order, the detail panel and the phone layout, and confirms that viewing writes nothing.

Open a booking by its description to inspect its source and supporting documents. Correct an imported booking through **Edit** and enter the reason. For a new historical transaction, enter the date from the receipt. If a save is interrupted, keep the tab open and check the previous submission before trying again. The draft is held in memory for the same authorized cashier.

**Closing** shows the workspace, dates, reconciliation mode, observed balances and server checks. Record outstanding evidence under **Open source questions** with a source reference. These questions are advisory. The review package covers the selected workspace and export dates. In manifest version 3, `technicallyComplete` describes the recorded package and `independentReview` describes review evidence. A technical close grants no independent approval.

Migration 037 adds the history of explicit wallet allocations. It creates no historical assignments. Keep a backup before deploying. Restoring a backup to an older release requires the matching schema and application version.
