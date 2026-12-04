$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'private-files.ps1')
$path=Join-Path (Get-Location) '.env'
function New-Secret { [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)) }
function Write-CredentialFile([string[]]$Lines) {
  $stage = New-PrivateDirectory (Split-Path $path)
  $temp = Join-Path $stage '.env'
  try {
    [IO.File]::WriteAllLines($temp,$Lines)
    Protect-CredentialFile $temp
    [IO.File]::Move($temp,$path,$true)
  } finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    [IO.Directory]::Delete($stage)
  }
}
if(Test-Path -LiteralPath $path){
  Protect-CredentialFile $path
  $before=@([IO.File]::ReadAllLines($path))
  $lines=$before
  if(!($lines -match '^BONFIRE_DB_OWNER_PASSWORD=')){
    # Before the rename BONFIRE_DB_PASSWORD was the owner's password and
    # BONFIRE_RUNTIME_PASSWORD the runtime role's. The values stay the same.
    $lines=@($lines -replace '^BONFIRE_DB_PASSWORD=','BONFIRE_DB_OWNER_PASSWORD=' -replace '^BONFIRE_RUNTIME_PASSWORD=','BONFIRE_DB_PASSWORD=')
  }
  $lines=@($lines -replace '^BONFIRE_PORT=','BONFIRE_HTTP_PORT=' -replace '^BONFIRE_PASSKEY_ORIGIN=','BONFIRE_WEBAUTHN_ORIGIN=' -replace '^BONFIRE_TZ=','BONFIRE_TIMEZONE=')
  # Only the exact value "true" selected plain HTTP.
  $lines=@($lines -replace '^BONFIRE_S3_USE_HTTP=(["'']?)true\1\s*$','BONFIRE_S3_USE_SSL=false' -replace '^BONFIRE_S3_USE_HTTP=.*$','BONFIRE_S3_USE_SSL=true')
  foreach($name in 'BONFIRE_DB_OWNER_PASSWORD','BONFIRE_DB_PASSWORD'){
    if(!($lines -match "^$name=")){ $lines+=($name+'='+(New-Secret)) }
  }
  if(($lines -join "`n") -cne ($before -join "`n")){
    Write-CredentialFile $lines
    Write-Output 'Updated the variable names in .env.'
  }
  return
}
Write-CredentialFile @(('BONFIRE_ADMIN_PASSWORD='+(New-Secret)),('BONFIRE_DB_OWNER_PASSWORD='+(New-Secret)),('BONFIRE_DB_PASSWORD='+(New-Secret)))
Write-Output 'Created local credentials in .env.'
