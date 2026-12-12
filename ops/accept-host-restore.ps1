# A rebuilt host takes over the backup of a lost installation. Only the
# encrypted archive, the archive key and the authenticator key survive the
# first installation. Synthetic records, disposable Compose projects.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'private-files.ps1')
$saved = @{}
foreach ($key in 'BONFIRE_DISPOSABLE_TEST','COMPOSE_PROJECT_NAME','BONFIRE_HTTP_PORT','BONFIRE_WEBAUTHN_ORIGIN','BONFIRE_DB_OWNER_PASSWORD','BONFIRE_DB_PASSWORD','BONFIRE_ADMIN_USERNAME','BONFIRE_ADMIN_PASSWORD') {
  $saved[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
$projects = @()
$passed = $false
$stage = New-PrivateDirectory ([IO.Path]::GetTempPath())
Push-Location (Join-Path $PSScriptRoot '..')
try {
  $env:BONFIRE_DISPOSABLE_TEST = '1'
  $env:BONFIRE_HTTP_PORT = '0'
  # Port 0 is no origin the app would start with; this run signs in by password only.
  $env:BONFIRE_WEBAUTHN_ORIGIN = 'http://localhost'
  # Both installations give their first account the name a new installation
  # gets, whatever the local .env says.
  $env:BONFIRE_ADMIN_USERNAME = 'admin'
  function New-Installation {
    $script:project = 'bonfire-host-restore-' + [guid]::NewGuid().ToString('N')
    $script:projects += $project
    $env:COMPOSE_PROJECT_NAME = $project
    foreach ($key in 'BONFIRE_ADMIN_PASSWORD','BONFIRE_DB_OWNER_PASSWORD','BONFIRE_DB_PASSWORD') {
      [Environment]::SetEnvironmentVariable($key,[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)),'Process')
    }
  }
  function Wait-Installation {
    docker compose up -d --build --wait
    if ($LASTEXITCODE) { throw 'The disposable installation did not start.' }
    $address = (docker compose port app 8080).Trim()
    if ($address -notmatch '^127\.0\.0\.1:[0-9]+$' -or $address -eq '127.0.0.1:8137') { throw 'The isolated test port is missing.' }
    $script:api = 'http://' + $address + '/api/'
  }
  function Connect-Account($password) {
    $script:session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
    $basic = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('admin:' + $password))
    $login = Invoke-WebRequest -Uri ($api + 'login') -MaximumRedirection 0 -Method Post -Headers @{Authorization='Basic ' + $basic}
    # This loopback API client uses the issued token directly; browsers are
    # held to the Secure cookie over real HTTPS in the browser checks.
    $cookie = @($login.Headers['Set-Cookie']) | Where-Object { $_ -match '^bonfire_session=' } | Select-Object -First 1
    if (!$cookie -or $cookie -notmatch '^bonfire_session=([A-Za-z0-9_-]+);') { throw 'No session issued by the disposable stack.' }
    $session.Cookies.Add([uri]$api,[Net.Cookie]::new('bonfire_session',$Matches[1],'/api/'))
  }
  function Send-Record($path, $data) {
    Invoke-RestMethod -Uri ($api + $path) -WebSession $session -Method Post -ContentType 'application/json' -Body (ConvertTo-Json -Depth 6 $data)
  }
  function Wait-Worker($action) {
    for ($try = 0; $try -lt 240; $try++) {
      $status = docker compose exec -T backup /app/bonfire operator-backup status | ConvertFrom-Json
      if (!$status.active -and $status.recent.Count -and $status.recent[0].action -eq $action) {
        if ($status.recent[0].outcome -ne 'ok') { throw "The $action job ended as $($status.recent[0].outcome): $($status.recent[0].message)" }
        return $status.recent[0]
      }
      Start-Sleep -Milliseconds 500
    }
    throw "The $action job did not finish."
  }
  function Get-Value($sql) {
    $value = docker compose exec -T db psql -X -At -v ON_ERROR_STOP=1 -U bonfire -d bonfire -c $sql
    if ($LASTEXITCODE) { throw 'The database did not answer.' }
    return "$value".Trim()
  }
  # A file reaches a volume through the service's own user, so that it gets
  # the owner the service expects. Pipes between native commands carry bytes
  # unchanged (PowerShell 7.4 or later).
  function Send-File($file, [string[]]$command) {
    if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'PowerShell 7.4 or later is required.' }
    if ($IsWindows) { cmd /c type $file | docker @command } else { cat $file | docker @command }
    if ($LASTEXITCODE) { throw "Could not hand $(Split-Path -Leaf $file) to the installation." }
  }
  function Get-KeyDigest($service, $path) {
    $line = docker compose exec -T $service sha256sum $path
    if ($LASTEXITCODE) { throw "Cannot read $path in $service." }
    return "$line".Split(' ')[0]
  }

  # The installation that will be lost.
  New-Installation
  $lostPassword = $env:BONFIRE_ADMIN_PASSWORD
  Wait-Installation
  Connect-Account $lostPassword
  $year = Send-Record 'years' @{Name='Uebung';Starts='2049-01-01';Ends='2049-12-31'}
  $event = Send-Record 'events' @{Name='Uebungsfest';Starts='2049-03-01';Ends='2049-03-01';Year=$year.ID}
  $target = [guid]::NewGuid().ToString()
  $null = Send-Record ('online?event=' + $event.ID) @{Ops=@(@{ID=[guid]::NewGuid().ToString();Target=$target;Kind='income';Data=@{Label='Uebungseintritt';Date='2049-03-01';Amount=125}})}
  $installation = Get-Value 'SELECT installation FROM backup_installation'
  docker compose exec -T backup /app/bonfire operator-backup backup local | Out-Null
  if ($LASTEXITCODE) { throw 'The worker refused the backup.' }
  $archive = (Wait-Worker 'backup').message
  $archiveKey = Get-KeyDigest 'backup' '/var/lib/bonfire-key/backup.key'
  $factorKey = Get-KeyDigest 'app' '/run/bonfire-totp/key'
  foreach ($copy in @('backup',('/var/lib/bonfire-backup/' + $archive),$archive),@('backup','/var/lib/bonfire-key/backup.key','backup.key'),@('app','/run/bonfire-totp/key','totp.key')) {
    docker cp ((docker compose ps -aq $copy[0]) + ':' + $copy[1]) (Join-Path $stage $copy[2])
    if ($LASTEXITCODE) { throw "Could not keep $($copy[2])." }
  }
  docker compose down -v
  if ($LASTEXITCODE) { throw 'Could not remove the first installation.' }
  Write-Output 'PASS the first installation is gone; its archive and two keys remain'

  # A new host with new passwords. Both keys are in place before anything starts.
  New-Installation
  docker compose build | Out-Null
  if ($LASTEXITCODE) { throw 'Could not build the second installation.' }
  Send-File (Join-Path $stage 'backup.key') @('compose','run','--rm','--no-deps','-T','--entrypoint','sh','backup','-c','umask 077 && cat > /var/lib/bonfire-key/backup.key')
  Send-File (Join-Path $stage 'totp.key') @('compose','run','--rm','--no-deps','-T','--entrypoint','sh','app','-c','umask 077 && cat > /run/bonfire-totp/key')
  Wait-Installation
  if ((Get-KeyDigest 'backup' '/var/lib/bonfire-key/backup.key') -ne $archiveKey -or (Get-KeyDigest 'app' '/run/bonfire-totp/key') -ne $factorKey) {
    throw 'The second installation replaced a key it was given.'
  }
  $fresh = Get-Value 'SELECT installation FROM backup_installation'
  if ($fresh -eq $installation) { throw 'The second installation is not a new one.' }
  Send-File (Join-Path $stage $archive) @('compose','exec','-T','backup','sh','-c',"cat > /var/lib/bonfire-backup/$archive")
  # The command returns once its own job has finished and fails unless that job succeeded.
  docker compose exec -T backup /app/bonfire operator-backup restore local $archive RESTORE | Out-Null
  if ($LASTEXITCODE) { throw 'The operator restore did not complete.' }
  if ((Get-Value 'SELECT installation FROM backup_installation') -ne $installation) { throw 'The restored database does not continue the lost installation.' }
  # The restored database is limited like a migrated one before any restart.
  if ((Get-Value "SELECT has_database_privilege('bonfire_runtime',current_database(),'TEMPORARY') OR has_database_privilege('bonfire_disclosure',current_database(),'TEMPORARY')") -ne 'f') { throw 'The restored database lets the application roles create temporary tables.' }
  if ((Get-Value "SELECT count(*) FROM pg_database WHERE datname LIKE 'bf_rollback_%'") -ne '1') { throw 'The displaced empty database was not kept.' }
  # The restored accounts apply: the lost installation's password signs in, the new one does not.
  for ($try = 0; $try -lt 30; $try++) {
    try { Connect-Account $lostPassword; break } catch { if ($try -eq 29) { throw } }
    Start-Sleep -Milliseconds 300
  }
  $book = Send-Record ('online?event=' + $event.ID) @{}
  $restored = @($book.entries | Where-Object { $_.ID -eq $target })
  if ($restored.Count -ne 1 -or $restored[0].Data.Amount -ne 125) { throw 'The synthetic receipt is missing after the restore.' }
  Write-Output 'PASS a new installation took over the archive from the host: records, accounts and installation identity are those of the lost one'
  $passed = $true
} finally {
  $leftover = @()
  foreach ($name in $projects) {
    docker compose -p $name down -v 2>$null | Out-Null
    if ($LASTEXITCODE) { $leftover += $name }
  }
  Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
  foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key,$saved[$key],'Process') }
  Pop-Location
  # Reported after the cleanup, and only when the test itself passed, so an
  # earlier failure keeps its own message.
  if ($leftover -and $passed) { throw "Could not remove the disposable projects: $($leftover -join ', ')" }
}
