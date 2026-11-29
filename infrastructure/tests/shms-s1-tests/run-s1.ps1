param(
    [ValidateSet('EMAIL','PHONE')][string]$IdentifierType = 'EMAIL',
    [switch]$IncludeWrongPassword,
    [switch]$CheckMongo,
    [int]$GatewayPort = 3000,
    [int]$S1Port = 3001
)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 22+ is required.' }

# Check Node.js installation
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw 'Node.js is not installed or not available in PATH.'
}

# Read Node.js version without JavaScript evaluation
$nodeVersion = node --version

if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.') {
    throw 'Unable to determine Node.js version.'
}

$version = [int]$Matches[1]

if ($version -lt 22) {
    throw 'Node.js 22+ is required.'
}

Write-Host "Node.js $nodeVersion detected." -ForegroundColor Green

Write-Host 'Use a dedicated ACTIVE STAFF test account, not a production/admin account.'
if ($IncludeWrongPassword) { Write-Warning 'One intentional wrong password attempt will be made at the end; it may affect failed-login count or lock the test account.' }
$credential = Get-Credential -Message "SHMS test account ($IdentifierType)"
if (-not $credential) { throw 'Credentials cancelled.' }
try {
    $inputObject = @{
        identifierType = $IdentifierType
        identifier = $credential.UserName
        password = $credential.GetNetworkCredential().Password
        includeWrongPassword = [bool]$IncludeWrongPassword
        checkMongo = [bool]$CheckMongo
        gatewayPort = $GatewayPort
        s1Port = $S1Port
    }
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($inputObject | ConvertTo-Json -Compress)))
    $encoded | & node (Join-Path $PSScriptRoot 's1-auth.test.mjs')
    $code = $LASTEXITCODE
} finally {
    Remove-Variable credential,inputObject,encoded -ErrorAction SilentlyContinue
}
exit $code
