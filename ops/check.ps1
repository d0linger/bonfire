#Requires -Version 7.4
# Runs the checks CI runs, with the tool versions CI uses (ops/tools.json), on
# Windows, Linux and macOS with PowerShell 7.4 or newer: before 7.4 a failing
# native command would not stop its check.
#   ./ops/check.ps1                      static checks, unit tests, audits and the build
#   ./ops/check.ps1 -Online              also the disposable online stack and the
#                                        transaction and mutation tests (Docker)
#   ./ops/check.ps1 -Only gosec,deadcode only the named checks
# Every check runs; the summary names those that failed.
param([switch]$Online, [string[]]$Only)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
# pwsh -File passes "-Only a,b" as one text.
$Only = @($Only | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
Push-Location (Join-Path $PSScriptRoot '..')
try {
  $tools = Get-Content -Raw ops/tools.json | ConvertFrom-Json
  # The race detector needs a C compiler, which CI's Linux runner has.
  $race = if ($IsLinux -or $IsMacOS) { @('-race') } else { @() }
  $python = if ($IsWindows) { 'python' } else { 'python3' }
  # The module's own packages: ./... would also take in a Go file that an npm
  # package ships in node_modules, which CI's analysis jobs never install.
  # Listed on first use inside a Go check, so a package that does not load
  # fails the Go checks alone and the others still run.
  $script:goPackages = $null
  function Get-GoPackages {
    if ($null -eq $script:goPackages) {
      $script:goPackages = @(go list -f '{{.Dir}}' ./... | ForEach-Object { './' + [IO.Path]::GetRelativePath((Get-Location).Path, $_).Replace('\', '/') } |
          Where-Object { $_ -notlike './node_modules/*' })
    }
    $script:goPackages
  }
  $checks = [ordered]@{
    gofmt = {
      $files = gofmt -l server migrations
      if ($files) { $files; throw 'gofmt would change these files.' }
    }
    vet = { $packages = Get-GoPackages; go vet @packages }
    staticcheck = { $packages = Get-GoPackages; go run "honnef.co/go/tools/cmd/staticcheck@$($tools.staticcheck)" @packages }
    eslint = { npm run lint }
    types = { npm run typecheck }
    'go-test' = { $packages = Get-GoPackages; go test @race -cover @packages }
    'node-test' = { npm test }
    layout = { node tests/layout-limits.mjs }
    gosec = { $packages = Get-GoPackages; go run "github.com/securego/gosec/v2/cmd/gosec@$($tools.gosec)" -quiet @packages }
    deadcode = {
      $packages = Get-GoPackages
      $found = go run "golang.org/x/tools/cmd/deadcode@$($tools.deadcode)" -test @packages
      if ($found) { $found; throw 'deadcode found unreachable functions.' }
    }
    govulncheck = { $packages = Get-GoPackages; go run "golang.org/x/vuln/cmd/govulncheck@$($tools.govulncheck)" @packages }
    'npm-audit' = { npm audit --package-lock-only --audit-level=high }
    gitleaks = {
      if (Get-Command gitleaks -ErrorAction SilentlyContinue) {
        gitleaks git --redact --no-banner --log-opts='--full-history -m HEAD' .
      } else {
        Write-Warning "gitleaks is not installed; CI scans the history with version $($tools.gitleaks.version)."
      }
    }
    build = {
      npm run build
      node tests/build-smoke.mjs
    }
  }
  if ($Online) {
    $checks['online'] = { ./ops/accept-online.ps1 }
    $checks['transactions'] = { ./ops/test-transactions.ps1 }
    $checks['mutations'] = { & $python ops/test-mutations.py }
  }
  if ($Only) {
    $unknown = $Only | Where-Object { !$checks.Contains($_) }
    if ($unknown) { throw "Unknown check: $($unknown -join ', '). Known: $($checks.Keys -join ', ')." }
  }
  $failed = @()
  foreach ($name in @($checks.Keys)) {
    if ($Only -and $name -notin $Only) { continue }
    Write-Host "== $name" -ForegroundColor Cyan
    $watch = [Diagnostics.Stopwatch]::StartNew()
    try {
      & $checks[$name]
      Write-Host ("   passed in {0:n0} s" -f $watch.Elapsed.TotalSeconds) -ForegroundColor Green
    } catch {
      Write-Host "   FAILED: $($_.Exception.Message)" -ForegroundColor Red
      $failed += $name
    }
  }
  if ($failed) { throw "Failed checks: $($failed -join ', ')" }
  Write-Host 'All checks passed.' -ForegroundColor Green
} finally {
  Pop-Location
}
