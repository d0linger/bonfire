# Run the normal online workflow with a fresh database and a random loopback port.
$ErrorActionPreference = 'Stop'
# The exit code of each command is checked below, so none ends the run itself.
$PSNativeCommandUseErrorActionPreference = $false
$project = 'bonfire-online-' + [guid]::NewGuid().ToString('N')
$original = @{}
foreach ($key in 'BONFIRE_DISPOSABLE_TEST','COMPOSE_PROJECT_NAME','BONFIRE_ADMIN_USERNAME','BONFIRE_ADMIN_PASSWORD','BONFIRE_URL','BONFIRE_HTTP_PORT','BONFIRE_WEBAUTHN_ORIGIN','BONFIRE_OFFLINE_ENABLED','BONFIRE_YEAR_FIXTURE_ID','BONFIRE_BACKUP_RESTORE_TEST','BONFIRE_TEXT_AUDIT') {
  $original[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
Push-Location (Join-Path $PSScriptRoot '..')
try {
  $env:BONFIRE_DISPOSABLE_TEST = '1'
  $env:COMPOSE_PROJECT_NAME = $project
  # The suites sign in as the account older installations have.
  $env:BONFIRE_ADMIN_USERNAME = 'leitung'
  $env:BONFIRE_ADMIN_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $listener.Start()
  try { $env:BONFIRE_HTTP_PORT = [string]$listener.LocalEndpoint.Port } finally { $listener.Stop() }
  $env:BONFIRE_WEBAUTHN_ORIGIN = "http://localhost:$env:BONFIRE_HTTP_PORT"
  $env:BONFIRE_OFFLINE_ENABLED = 'false'
  docker compose up -d --build --wait
  if ($LASTEXITCODE) { throw 'Failed to start the online test installation.' }
  $env:BONFIRE_URL = 'http://' + (docker compose port app 8080).Trim()
  Get-Content -Raw -LiteralPath tests/login-windows.sql | docker compose exec -T db psql -X -q -v ON_ERROR_STOP=1 -U bonfire -d bonfire
  if ($LASTEXITCODE) { throw "Login window regression failed." }
  Write-Output "PASS independent login limits under counter pressure and removal of expired windows"
  $env:BONFIRE_YEAR_FIXTURE_ID = (docker compose exec -T db psql -X -qAt -v ON_ERROR_STOP=1 -U bonfire -d bonfire -c "INSERT INTO events(id,name,starts,ends) VALUES(gen_random_uuid(),'Fiktiver Altbestand','2026-03-01','2026-03-02') RETURNING id").Trim()
  if ($LASTEXITCODE -or !$env:BONFIRE_YEAR_FIXTURE_ID) { throw 'Failed to prepare the synthetic legacy records.' }
  # Every text the suites bring on screen is collected and checked against
  # the German dictionary. The page does not mark user data, so the list also
  # holds the suites' own labels and amounts; it is a report to read, written
  # beside the test results. tests/i18n.test.mjs is the check that fails on an
  # interface text without a German wording.
  $textAudit = Join-Path ([IO.Path]::GetTempPath()) ($project + '-texts.jsonl')
  $env:BONFIRE_TEXT_AUDIT = $textAudit
  foreach ($suite in 'years','online-api','duplicate-reference','attachments','prices','wallet-settlement','wallet-catalog','wallet-catalog-ui','wallet-receipts','wallet-counting','one-hand-counting','event-phone','event-handover','receipt-photo','receipt-open','receipt-check','receipt-pages','quick-entry','backup-warning','backup-schedule','offsite-tests','field-errors','server-restart','open-items','booking-detail','removed-bookings','receipt-moves','waiting-receipts','receipt-links','receipt-photos','receipt-match','invoice-form','cash-audit','journal-view','journal-window','cashbook-finding','cashbook-filters','language','donation-reports','year-workplace','prior-balances','record-recovery','event-cleanup','event-assignment','login','admin-navigation','quick-navigation','history-navigation','global-search','page-search','amount-fields','overview-chart','repeat-booking','payment-reminder','previous-event','admin-users','account-security','second-step','sign-ins','finger-sign-in','admin-audit','admin-appearance','admin-phone','on-demand','action-spacing','documents','import-review','bank-import','word-layout','profile-exports','documents-page','event-folder','sending-notes','phone-layout','phone-overview','sponsor-renewals','page-reach','contact-merge','contact-page','invoice-run','assembly-report','reports-page','yearly-report','balance-check','earmarked-funds','own-tasks','annual-plan','incoming-invoices','pay-by-code','share-receipt','tax-office','sponsor-payments','donor-link','donor-check','cash-slips','slip-receipts','own-receipt','booking-questions','audit-checks','forgotten-password','sponsor-letters','book-checks') {
    node "tests/$suite.mjs"
    if ($LASTEXITCODE) { throw "Test failed in tests/$suite.mjs" }
  }
  if (!(Test-Path -LiteralPath $textAudit)) { throw 'The suites collected no screen texts.' }
  # A value the program failed to fill in shows as one of these words.
  $unfilled = @(Get-Content -LiteralPath $textAudit -Encoding utf8 | Where-Object { $_ -cmatch '\bundefined\b|\bNaN\b|\[object ' })
  if ($unfilled) { throw ('The screen showed a value that was not filled in: ' + ($unfilled -join ', ')) }
  $untranslated = @(node ops/i18n-catalogue.mjs --untranslated $textAudit | Where-Object { $_ })
  if ($LASTEXITCODE) { throw 'The screen texts could not be checked.' }
  $dir = New-Item -ItemType Directory -Path (Join-Path 'test-results' $project) -Force
  $report = Join-Path $dir.FullName 'screen-texts-without-german.txt'
  Set-Content -LiteralPath $report -Value $untranslated -Encoding utf8
  Write-Output ("NOTE " + $untranslated.Count + " shown texts have no dictionary entry, most of them test data: " + $report)
  # The list goes into the log too, so a CI run keeps it.
  $untranslated | ForEach-Object { Write-Output ("  " + $_) }
  $env:BONFIRE_TEXT_AUDIT = $null
  Remove-Item -LiteralPath $textAudit
  $keyFile = Join-Path $dir.FullName 'uebung.key'
  node ops/crypt.mjs keygen $keyFile
  if ($LASTEXITCODE) { throw 'Failed to generate the test key.' }
  $badKey = Join-Path $dir.FullName 'invalid-test.key'
  [IO.File]::WriteAllText($badKey,'invalid disposable key')
  $historyQuery = 'SELECT count(*) FROM backup_history'
  $beforeFailure = docker compose exec -T db psql -X -At -v ON_ERROR_STOP=1 -U bonfire -d bonfire -c $historyQuery
  if ($LASTEXITCODE) { throw 'Cannot inspect backup history.' }
  $rotationFailed = $false
  try { & ./ops/rotate-backup.ps1 -Directory $dir.FullName -KeyFile $badKey *> $null } catch { $rotationFailed = $true }
  $afterFailure = docker compose exec -T db psql -X -At -v ON_ERROR_STOP=1 -U bonfire -d bonfire -c $historyQuery
  if ($LASTEXITCODE -or !$rotationFailed -or $beforeFailure -ne $afterFailure) { throw 'Failed encryption must not advance backup history.' }
  Write-Output 'PASS failed encryption preserved backup freshness'
  $archive = & ./ops/rotate-backup.ps1 -Directory $dir.FullName -KeyFile $keyFile
  & ./ops/verify-restore.ps1 -Path $archive -KeyFile $keyFile
  $env:BONFIRE_BACKUP_RESTORE_TEST = 'isolated'
  node tests/admin-backup.mjs
  if ($LASTEXITCODE) { throw 'Database switchover failed during restore.' }
  # The operator's one-step restore from the host takes over the newest local archive.
  $worker = docker compose exec -T backup /app/bonfire operator-backup status | ConvertFrom-Json
  $newest = @($worker.files | Where-Object { $_.target -eq 'local' })[0].name
  if ($LASTEXITCODE -or !$newest) { throw 'No local archive for the operator restore.' }
  # The command returns once its own job has finished and fails unless that job succeeded.
  docker compose exec -T backup /app/bonfire operator-backup restore local $newest RESTORE | Out-Null
  if ($LASTEXITCODE) { throw 'The operator restore did not complete.' }
  Write-Output 'PASS operator restore from the host took over the newest local archive'
} finally {
  try {
    docker compose -p $project down -v
    $leftBehind = $LASTEXITCODE
    if ($leftBehind) { Write-Warning "Containers or volumes of $project may be left behind." }
    # Its images were built for this run alone and would fill the disk. One left
    # behind is a warning: an error here would hide why the run itself failed.
    $built = @(docker image ls --quiet --filter "label=com.docker.compose.project=$project" | Sort-Object -Unique)
    if ($LASTEXITCODE) { Write-Warning "The images of $project cannot be listed and may be left behind." }
    if ($built) {
      docker image rm --force $built | Out-Null
      if ($LASTEXITCODE) { Write-Warning "Not every image of $project was removed: $built" }
    }
  } finally {
    foreach ($key in $original.Keys) { [Environment]::SetEnvironmentVariable($key,$original[$key],'Process') }
    Pop-Location
  }
}
# Not in the block above: there it would hide why the run itself failed.
if ($leftBehind) { throw "The test installation $project could not be removed." }
# An image left behind is no failure, also for a caller that reads the exit code.
exit 0
