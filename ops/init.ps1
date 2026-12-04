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
# The names this run changes: each old name it carries over, the new name it
# gets, and each password it adds.
$renamed=@()
# Where the new name is already set, the old one stays as it is: it is not read
# any more, and renamed it would take the new one's place.
function Rename-Setting([string[]]$Lines,[string]$Old,[string]$New) {
  if((Test-Setting $Lines $New) -or !(Test-Setting $Lines $Old)){ return $Lines }
  $script:renamed+=$Old,$New
  $Lines -creplace ($before+$Old+$after),('${1}'+$New)
}
if(Test-Path -LiteralPath $path){
  Protect-CredentialFile $path
  $found=@([IO.File]::ReadAllLines($path))
  $lines=$found
  # Before the rename BONFIRE_DB_PASSWORD was the owner's password and
  # BONFIRE_RUNTIME_PASSWORD the runtime role's. Both values stay the same.
  $lines=@(Rename-Setting $lines 'BONFIRE_DB_PASSWORD' 'BONFIRE_DB_OWNER_PASSWORD')
  $lines=@(Rename-Setting $lines 'BONFIRE_RUNTIME_PASSWORD' 'BONFIRE_DB_PASSWORD')
  $lines=@(Rename-Setting $lines 'BONFIRE_PORT' 'BONFIRE_HTTP_PORT')
  $lines=@(Rename-Setting $lines 'BONFIRE_PASSKEY_ORIGIN' 'BONFIRE_WEBAUTHN_ORIGIN')
  $lines=@(Rename-Setting $lines 'BONFIRE_TZ' 'BONFIRE_TIMEZONE')
  # Only the exact value "true" selected plain HTTP. Compose drops quotes
  # around a value and a comment that follows it: from a space and "#" on in
  # an unquoted value, or directly after the closing quote.
  $http=$before+'BONFIRE_S3_USE_HTTP\s*[=:]\s*'
  if((Test-Setting $lines 'BONFIRE_S3_USE_HTTP') -and !(Test-Setting $lines 'BONFIRE_S3_USE_SSL')){
    $renamed+='BONFIRE_S3_USE_HTTP','BONFIRE_S3_USE_SSL'
    $lines=@($lines -creplace ($http+'(?:(["''])true\2\s*(?:#.*)?|true\s*(?: #.*)?)$'),'${1}BONFIRE_S3_USE_SSL=false' -creplace ($http+'.*$'),'${1}BONFIRE_S3_USE_SSL=true')
  }
  foreach($name in 'BONFIRE_DB_OWNER_PASSWORD','BONFIRE_DB_PASSWORD'){
    if(!(Test-Setting $lines $name)){ $renamed+=$name; $lines+=($name+'='+(New-Secret)) }
  }
  # A value that Compose computes from one of these names would change with this
  # run, and a computed BONFIRE_S3_USE_HTTP cannot be carried over line by line.
  $computed='^\s*[^#\s].*\$\{?(?:'+($renamed -join '|')+')(?![A-Z0-9_])'
  if($renamed -and (($found -cmatch $computed) -or (('BONFIRE_S3_USE_HTTP' -in $renamed) -and ($found -cmatch ($http+'.*\$'))))){
    throw 'This .env computes a value from a setting that this run renames or adds. Change the file by hand; README.md lists the names.'
  }
  if(($lines -join "`n") -cne ($found -join "`n")){
    Write-CredentialFile $lines
    Write-Output 'Updated the variable names in .env.'
  }
  return
}
Write-CredentialFile @(('BONFIRE_ADMIN_PASSWORD='+(New-Secret)),('BONFIRE_DB_OWNER_PASSWORD='+(New-Secret)),('BONFIRE_DB_PASSWORD='+(New-Secret)))
Write-Output 'Created local credentials in .env.'
