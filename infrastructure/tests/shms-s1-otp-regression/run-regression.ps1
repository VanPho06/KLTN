[CmdletBinding()]
param(
    [ValidateSet('Version','Resend','Expiry','Attempts')][string]$Scenario = 'Version',
    [string]$ResumeAccountId = ''
)
$ErrorActionPreference = 'Stop'
$nodeVersion = node --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.') { throw 'Unable to determine Node.js version.' }
if ([int]$Matches[1] -lt 22) { throw 'Node.js 22+ required.' }
if (-not (Test-Path '.\services\identity-patient-service\package.json')) { throw 'Run from SHMS root.' }
if ($ResumeAccountId -and $ResumeAccountId -notmatch '^[a-fA-F0-9]{24}$') { throw 'Invalid ResumeAccountId.' }
Write-Host 'LOCAL DEV ONLY. Use a dedicated phone you own. Real SMS may incur charges.' -ForegroundColor Yellow
Write-Host 'Version/Resend may send 2 SMS and activate the account. Expiry/Attempts send 1 SMS and normally leave PENDING.'
Write-Host 'No direct DB writes, no reset, no deletion. Fresh accounts remain in DB.'
$phone = Read-Host 'Dedicated test phone (10 digits starting with 0)'
if ($phone -notmatch '^0\d{9}$') { throw 'Invalid phone.' }
if ((Read-Host 'Type TEST to authorize real SMS and test account changes') -cne 'TEST') { throw 'Cancelled.' }
$env:SHMS_REGRESSION_PHONE = $phone
try {
    $nodeArgs = @((Join-Path $PSScriptRoot 'otp-regression.mjs'), '--scenario', $Scenario)
    if ($ResumeAccountId) { $nodeArgs += @('--resume', $ResumeAccountId) }
    & node @nodeArgs
    $result = $LASTEXITCODE
} finally { Remove-Item Env:SHMS_REGRESSION_PHONE -ErrorAction SilentlyContinue }
exit $result
