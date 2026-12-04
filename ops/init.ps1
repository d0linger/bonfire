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
# A setting as Compose reads it: after optional indentation and "export", and
# before "=" or ":" with optional spaces. Names are case-sensitive.
$before='^(\s*(?:export\s+)?)'
$after='(?=\s*[=:])'
function Test-Setting([string[]]$Lines,[string]$Name) { [bool]($Lines -cmatch ($before+$Name+$after)) }
# Where the new name is already set, the old one stays as it is: it is not read
# any more, and renamed it would take the new one's place.
function Rename-Setting([string[]]$Lines,[string]$Old,[string]$New) {
  if(Test-Setting $Lines $New){ return $Lines }
  $Lines -creplace ($before+$Old+$after),('${1}'+$New)
}
if(Test-Path -LiteralPath $path){
  Protect-CredentialFile $path
  $found=@([IO.File]::ReadAllLines($path))
  $lines=$found
  if(!(Test-Setting $lines 'BONFIRE_DB_OWNER_PASSWORD')){
    # Before the rename BONFIRE_DB_PASSWORD was the owner's password.
    $lines=@(Rename-Setting $lines 'BONFIRE_DB_PASSWORD' 'BONFIRE_DB_OWNER_PASSWORD')
  }
  # BONFIRE_RUNTIME_PASSWORD was the runtime role's. Both values stay the same.
  $lines=@(Rename-Setting $lines 'BONFIRE_RUNTIME_PASSWORD' 'BONFIRE_DB_PASSWORD')
  $lines=@(Rename-Setting $lines 'BONFIRE_PORT' 'BONFIRE_HTTP_PORT')
  $lines=@(Rename-Setting $lines 'BONFIRE_PASSKEY_ORIGIN' 'BONFIRE_WEBAUTHN_ORIGIN')
  $lines=@(Rename-Setting $lines 'BONFIRE_TZ' 'BONFIRE_TIMEZONE')
  # Only the exact value "true" selected plain HTTP. Compose drops quotes
  # around a value and a comment that follows it: after a space, or directly
  # after the closing quote.
  $http=$before+'BONFIRE_S3_USE_HTTP\s*[=:]\s*'
  if(!(Test-Setting $lines 'BONFIRE_S3_USE_SSL')){
    $lines=@($lines -creplace ($http+'(?:(["''])true\2\s*(?:#.*)?|true(?:\s+#.*|\s*))$'),'${1}BONFIRE_S3_USE_SSL=false' -creplace ($http+'.*$'),'${1}BONFIRE_S3_USE_SSL=true')
  }
  # A value that Compose computes from a renamed setting, or a computed
  # BONFIRE_S3_USE_HTTP, cannot be carried over line by line. BONFIRE_DB_PASSWORD
  # counts only where it was the owner's password and is renamed.
  $old='RUNTIME_PASSWORD|PORT|PASSKEY_ORIGIN|TZ|S3_USE_HTTP'
  if(!(Test-Setting $found 'BONFIRE_DB_OWNER_PASSWORD')){ $old='DB_PASSWORD|'+$old }
  $computed='\$\{?BONFIRE_(?:'+$old+')(?![A-Z0-9_])'
  if((($lines -join "`n") -cne ($found -join "`n")) -and (($found -cmatch ('^\s*[^#\s].*'+$computed)) -or ($found -cmatch ($before+'BONFIRE_S3_USE_HTTP\s*[=:].*\$')))){
    throw 'This .env computes a value from a renamed setting. Rename its variables by hand; README.md lists the names.'
  }
  foreach($name in 'BONFIRE_DB_OWNER_PASSWORD','BONFIRE_DB_PASSWORD'){
    if(!(Test-Setting $lines $name)){ $lines+=($name+'='+(New-Secret)) }
  }
  if(($lines -join "`n") -cne ($found -join "`n")){
    Write-CredentialFile $lines
    Write-Output 'Updated the variable names in .env.'
  }
  return
}
Write-CredentialFile @(('BONFIRE_ADMIN_PASSWORD='+(New-Secret)),('BONFIRE_DB_OWNER_PASSWORD='+(New-Secret)),('BONFIRE_DB_PASSWORD='+(New-Secret)))
Write-Output 'Created local credentials in .env.'
