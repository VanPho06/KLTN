[CmdletBinding()]
param(
    [switch]$SendOtp,
    [string]$ResumeAccountId = ''
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js is not available in PATH.' }
$nodeVersion = node --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.') { throw 'Unable to determine Node.js version.' }
if ([int]$Matches[1] -lt 22) { throw 'Node.js 22+ is required.' }
$root = (Get-Location).Path
if (-not (Test-Path (Join-Path $root 'compose.yaml'))) { throw 'Run from SHMS root (compose.yaml required).' }
Write-Host 'Use only a dedicated test phone number that you own or are authorized to use.'
Write-Host 'This test creates or updates a PENDING test account via API. It does not delete data.'
$phone = Read-Host 'Test phone (10 digits, starts with 0)'
if ($phone -notmatch '^0\d{9}$') { throw 'Invalid phone format.' }
if ($ResumeAccountId -and $ResumeAccountId -notmatch '^[a-fA-F0-9]{24}$') { throw 'Invalid ResumeAccountId.' }
if ($SendOtp) { Write-Host 'One real OTP request may send SMS and incur a charge. A second immediate request tests rate limiting.' -ForegroundColor Yellow }
if ((Read-Host 'Type TEST to authorize test account changes') -cne 'TEST') { throw 'Cancelled.' }
$env:SHMS_PATIENT_TEST_PHONE = $phone
try {
    $nodeArgs = @((Join-Path $PSScriptRoot 's1-patient.test.mjs'))
    if ($SendOtp) { $nodeArgs += '--send-otp' }
    if ($ResumeAccountId) { $nodeArgs += @('--resume', $ResumeAccountId) }
    & node @nodeArgs
    $result = $LASTEXITCODE
} finally {
    Remove-Item Env:SHMS_PATIENT_TEST_PHONE -ErrorAction SilentlyContinue
}
exit $result
