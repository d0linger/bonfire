#Requires -Version 7.4
param([string]$CoverProfile)
# The tests use PostgreSQL servers of their own with the normal migration and runtime grants.
# One test interrupts every statement of a whole year's work and takes nearly half of the
# time. It runs beside all others, each part with a server of its own.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$longest = '^TestTransactionalRecovery$'
$run = 'bonfire-tx-' + [guid]::NewGuid().ToString('N')
$folder = Join-Path ([IO.Path]::GetTempPath()) $run
$parts = @(
  @{ Name = "$run-year"; Title = 'A whole year, each statement interrupted'; Select = "-test.run=$longest" }
  @{ Name = "$run-others"; Title = 'All other tests'; Select = "-test.skip=$longest" }
)
$original = [Environment]::GetEnvironmentVariable('POSTGRES_PASSWORD','Process')
Push-Location (Join-Path $PSScriptRoot '..')
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'The document renderer build failed.' }
  $null = New-Item -ItemType Directory -Path $folder
  # Built once, so that both parts report the same statements.
  $tests = Join-Path $folder ($IsWindows ? 'server.test.exe' : 'server.test')
  $cover = @(if ($CoverProfile) { '-covermode=set' })
  go test -c @cover -o $tests ./server
  $env:POSTGRES_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
  # The database release that production runs, pinned in the Dockerfile.
  $image = (Select-String -LiteralPath Dockerfile -Pattern '^FROM (postgres:\S+) AS database$').Matches[0].Groups[1].Value
  foreach ($part in $parts) {
    $null = docker run -d --name $part.Name -e POSTGRES_PASSWORD -e POSTGRES_DB=bonfire_tx_tests --publish 127.0.0.1::5432 --health-cmd 'pg_isready -h 127.0.0.1' --health-interval 1s --health-retries 30 $image
    $part.Started = $true
  }
  foreach ($part in $parts) {
    for ($attempt=0; $attempt -lt 45; $attempt++) {
      if ((docker inspect --format '{{.State.Health.Status}}' $part.Name) -eq 'healthy') { break }
      Start-Sleep -Seconds 1
    }
    if ($attempt -eq 45) { throw 'Disposable PostgreSQL did not start.' }
    $address = (docker port $part.Name 5432/tcp).Trim()
    if ($address -notmatch '^127\.0\.0\.1:([0-9]+)$') { throw 'Expected a disposable loopback port.' }
    $port = $Matches[1]
    $part.Said = Join-Path $folder "$($part.Name).txt"
    $part.Profile = Join-Path $folder "$($part.Name).cover"
    $arguments = @('-test.paniconexit0','-test.count=1','-test.timeout=20m',$part.Select)
    if ($CoverProfile) { $arguments += '"-test.coverprofile={0}"' -f $part.Profile }
    $part.Watch = [Diagnostics.Stopwatch]::StartNew()
    $part.Process = Start-Process -FilePath $tests -ArgumentList $arguments -WorkingDirectory server -PassThru -NoNewWindow `
      -RedirectStandardOutput $part.Said -RedirectStandardError "$($part.Said).errors" `
      -Environment @{ BONFIRE_TEST_PGPORT = $port; BONFIRE_TEST_PGPASSWORD = $env:POSTGRES_PASSWORD }
    # Read now, the exit code is still known once the process has ended.
    $null = $part.Process.Handle
  }
  # The shorter part is reported as soon as it ends.
  $open = [Collections.Generic.List[object]]$parts
  while ($open.Count) {
    $done = $open | Where-Object { $_.Process.HasExited } | Select-Object -First 1
    if (!$done) { Start-Sleep -Seconds 1; continue }
    $null = $open.Remove($done)
    $done.Process.WaitForExit()
    Write-Output ('== {0}: {1:n0} s, exit code {2}' -f $done.Title, $done.Watch.Elapsed.TotalSeconds, $done.Process.ExitCode)
    Get-Content -LiteralPath $done.Said, "$($done.Said).errors"
  }
  $failed = @($parts | Where-Object { $_.Process.ExitCode -ne 0 } | ForEach-Object { $_.Title })
  if ($failed) { throw "Transaction tests failed: $($failed -join ', ')." }
  if ($CoverProfile) {
    # A statement is covered when either part reached it.
    $reached = [Collections.Generic.Dictionary[string,int]]::new()
    foreach ($part in $parts) {
      foreach ($line in [IO.File]::ReadLines($part.Profile)) {
        if ($line -eq 'mode: set') { continue }
        $at = $line.LastIndexOf(' ')
        $block = $line.Substring(0, $at)
        $reached[$block] = [Math]::Max([int]$line.Substring($at + 1), ($reached.ContainsKey($block) ? $reached[$block] : 0))
      }
    }
    Set-Content -LiteralPath $CoverProfile -Value (@('mode: set') + $reached.GetEnumerator().ForEach({ "$($_.Key) $($_.Value)" }))
  }
} finally {
  try {
    foreach ($part in $parts) {
      if ($part.Process -and !$part.Process.HasExited) { $part.Process.Kill($true); $part.Process.WaitForExit() }
    }
    # In one command, so that one that cannot be removed does not keep the other.
    $started = @($parts | Where-Object { $_.Started } | ForEach-Object { $_.Name })
    if ($started) { docker rm --force --volumes @started | Out-Null }
    if (Test-Path -LiteralPath $folder) { Remove-Item -LiteralPath $folder -Recurse -Force }
  } finally {
    [Environment]::SetEnvironmentVariable('POSTGRES_PASSWORD',$original,'Process')
    Pop-Location
  }
}
