$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
Push-Location $root
try {
  $v = node --version
  if ($LASTEXITCODE -ne 0 -or $v -notmatch '^v(\d+)\.') { throw 'Node.js not available' }
  if ([int]$Matches[1] -lt 22) { throw 'Node.js 22+ required' }
  Write-Host 'Build S1 from current local source...'
  & pnpm --filter '@shms/identity-patient-service' run build
  if ($LASTEXITCODE -ne 0) { throw 'S1 build failed. Fix TypeScript before testing.' }
  & node (Join-Path $PSScriptRoot 'staff-integration.mjs')
  $result = $LASTEXITCODE
} finally { Pop-Location }
exit $result
