param([string]$MongoImage = 'mongo:8.0', [string]$RabbitImage = 'rabbitmq:4-management', [string]$Python = '')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
if (!$Python) {
  $venv = Join-Path $root 'infrastructure\ai-scheduling-service\.venv\Scripts\python.exe'
  if (Test-Path $venv) { $Python = $venv } else { $Python = 'python' }
}
if (Test-Path $Python) { $Python = (Resolve-Path $Python).Path }
$service = Join-Path $root 'services\billing-service'
$run = [Guid]::NewGuid().ToString('N')
$name = "shms-int-mongo-$run"
$rs = "test_$run"
$report = Join-Path $PSScriptRoot "reports\$((Get-Date).ToString('yyyyMMdd-HHmmss'))-$($run.Substring(0,8))"
New-Item -ItemType Directory -Force -Path $report | Out-Null
$rabbitName = "shms-int-rabbit-$run"
$rabbitUser = "test_$run"
$rabbitPass = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
$rabbitCreated = $false
$created = $false; $exit = 1; $stage = 'preflight'
# Capture native exit codes, even when Docker/mongosh writes to stderr on Windows PowerShell 5.1.
function Invoke-DockerCapture {
  param([string[]]$Arguments)
  $ErrorActionPreference = 'Continue'
  $PSNativeCommandUseErrorActionPreference = $false
  $lines = & docker @Arguments 2>&1
  $code = $LASTEXITCODE
  return [pscustomobject]@{ Code = $code; Text = (($lines | ForEach-Object { $_.ToString() }) -join "`n") }
}
function Get-OwnedContainer {
  param([string]$ContainerName = $name)
  $info = Invoke-DockerCapture -Arguments @('inspect', '--type', 'container', $ContainerName)
  if ($info.Code -ne 0) { throw "Cannot inspect test container: $($info.Text)" }
  $items = @($info.Text | ConvertFrom-Json)
  if ($items.Count -ne 1 -or $items[0].Name -ne "/$ContainerName" -or $items[0].Config.Labels.'shms.test.run' -ne $run) {
    throw 'Test container ownership check failed'
  }
  return $items[0]
}
# Explicit IPv4 and direct connection inside the NEW container. No host MongoDB URI is read.
$mongoShellUri = 'mongodb://127.0.0.1:27017/admin?directConnection=true&serverSelectionTimeoutMS=2000&connectTimeoutMS=2000'
function Invoke-TestMongo {
  param([string]$Script)
  return Invoke-DockerCapture -Arguments @('exec', $name, 'mongosh', $mongoShellUri, '--quiet', '--eval', $Script)
}
function Wait-TestMongo {
  param([string]$Phase, [string]$Script, [string]$Marker, [int]$Seconds = 120)
  $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
  $last = ''
  do {
    $state = Get-OwnedContainer
    if (!$state.State.Running) { throw "MongoDB container stopped (exit=$($state.State.ExitCode), status=$($state.State.Status))" }
    $result = Invoke-TestMongo -Script $Script
    if ($result.Code -eq 0 -and ($result.Text -split '\r?\n' | Where-Object { $_.Trim() -eq $Marker })) {
      Write-Host "OK: $Phase"
      return
    }
    $last = "exit=$($result.Code) $($result.Text)"
    Start-Sleep -Seconds 2
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "$Phase failed: $last"
}
try {
  if (!(Test-Path (Join-Path $service 'package.json'))) { throw 'SHMS root not found. Extract into infrastructure/tests.' }
  Push-Location $root
  try {
    $stage = 'node-version'
    $nodeVersion = & node -p 'parseInt(process.versions.node,10)'
    if ($LASTEXITCODE -ne 0 -or [int]$nodeVersion -lt 24) { throw 'Node.js 24 or newer is required' }
    $stage = 'build'
    & pnpm --filter '@shms/identity-patient-service...' --filter '@shms/access-service...' --filter '@shms/clinical-service...' --filter '@shms/diagnostics-service...' --filter '@shms/billing-service...' --filter '@shms/api-gateway...' run build
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
    $stage = 'docker'
    $dockerInfo = Invoke-DockerCapture -Arguments @('info', '--format', '{{.ServerVersion}}')
    if ($dockerInfo.Code -ne 0) { throw "Docker unavailable: $($dockerInfo.Text)" }
    Write-Host "Docker: $($dockerInfo.Text)"
    $start = Invoke-DockerCapture -Arguments @('run', '-d', '--name', $name, '--label', "shms.test.run=$run", '-p', '127.0.0.1::27017', $MongoImage, 'mongod', '--replSet', $rs, '--bind_ip_all')
    if ($start.Code -ne 0) { throw "Cannot create isolated MongoDB: $($start.Text)" }
    $created = $true
    Write-Host "Test container: $name"
    $stage = 'mongo-ping'
    Wait-TestMongo -Phase 'mongod ping' -Script "if(db.adminCommand({ping:1}).ok===1) print('SHMS_PING_OK'); else quit(1);" -Marker 'SHMS_PING_OK'
    $stage = 'replica-init'
    # Initiation is retry-safe: a prior successful initiation can be observed after a reconnect.
    $init = "try { const h=db.hello(); if(h.setName==='$rs') { print('SHMS_INIT_OK'); } else if(h.setName) { quit(2); } else { const r=db.adminCommand({replSetInitiate:{_id:'$rs',members:[{_id:0,host:'localhost:27017'}]}}); if(r.ok===1) print('SHMS_INIT_OK'); else quit(1); } } catch(e) { if(e.code===23) { print('SHMS_INIT_OK'); } else { print(e.name+': '+e.message); quit(1); } }"
    Wait-TestMongo -Phase 'replica initialization' -Script $init -Marker 'SHMS_INIT_OK'
    $stage = 'replica-primary'
    $primary = "const h=db.hello(); if(h.isWritablePrimary===true && h.setName==='$rs') print('SHMS_PRIMARY_OK'); else quit(1);"
    Wait-TestMongo -Phase 'replica primary' -Script $primary -Marker 'SHMS_PRIMARY_OK'
    $stage = 'host-port'
    $state = Get-OwnedContainer
    $bindings = @($state.NetworkSettings.Ports.'27017/tcp')
    if ($bindings.Count -ne 1 -or $bindings[0].HostIp -ne '127.0.0.1' -or $bindings[0].HostPort -notmatch '^\d{1,5}$') { throw 'Unexpected Docker port mapping' }
    $port = [int]$bindings[0].HostPort
    if ($port -lt 1 -or $port -gt 65535) { throw 'Invalid mapped port' }
    # Test the mapped host socket before giving the address to the Node runner.
    $stage = 'host-connectivity'
    $socketReady = $false
    for ($i=0; $i -lt 15; $i++) {
      $client = New-Object System.Net.Sockets.TcpClient
      try {
        $attempt = $client.ConnectAsync('127.0.0.1', $port)
        if ($attempt.Wait(1000) -and $client.Connected) { $socketReady = $true; break }
      } catch { } finally { $client.Dispose() }
      Start-Sleep -Seconds 1
    }
    if (!$socketReady) { throw "Cannot connect to isolated MongoDB mapped port $port" }
    Write-Host "OK: isolated MongoDB host port $port"
    $stage = 'rabbit-start'
    $rabbit = Invoke-DockerCapture -Arguments @('run','-d','--name',$rabbitName,'--label',"shms.test.run=$run",'-p','127.0.0.1::5672','-e',"RABBITMQ_DEFAULT_USER=$rabbitUser",'-e',"RABBITMQ_DEFAULT_PASS=$rabbitPass",$RabbitImage)
    if ($rabbit.Code -ne 0) { throw 'Cannot start isolated RabbitMQ container' }
    $rabbitCreated = $true
    $stage = 'rabbit-ready'
    $rabbitReady = $false
    $deadline = [DateTime]::UtcNow.AddSeconds(120)
    $lastRabbitProbe = 'Waiting for server-generated cookie'
    do {
      $rabbitState = Get-OwnedContainer -ContainerName $rabbitName
      if (!$rabbitState.State.Running) {
        throw "Test RabbitMQ container stopped (exit=$($rabbitState.State.ExitCode), oom=$($rabbitState.State.OOMKilled))"
      }
      # Do not start any Erlang CLI before the server has created its cookie.
      # Docker exec may default to root while the official entrypoint drops to rabbitmq.
      # A root CLI can create a root-owned 0400 cookie and break server startup.
      $cookie = Invoke-DockerCapture -Arguments @('exec','--user','rabbitmq',$rabbitState.Id,'sh','-c','test -s /var/lib/rabbitmq/.erlang.cookie && test -r /var/lib/rabbitmq/.erlang.cookie')
      if ($cookie.Code -eq 0) {
        $ping = Invoke-DockerCapture -Arguments @('exec','--user','rabbitmq','-e','HOME=/var/lib/rabbitmq',$rabbitState.Id,'rabbitmq-diagnostics','-q','check_running')
        if ($ping.Code -eq 0) { $rabbitReady = $true; break }
        $lastRabbitProbe = $ping.Text.Replace($rabbitPass,'[REDACTED]')
      } else {
        $lastRabbitProbe = 'Waiting for nonempty cookie readable by rabbitmq'
      }
      Start-Sleep -Seconds 2
    } while ([DateTime]::UtcNow -lt $deadline)
    if (!$rabbitReady) { throw "RabbitMQ not ready: $lastRabbitProbe" }
    Write-Host 'OK: RabbitMQ running (probe as rabbitmq)'
    $bindings = @((Get-OwnedContainer -ContainerName $rabbitName).NetworkSettings.Ports.'5672/tcp')
    if ($bindings.Count -ne 1 -or $bindings[0].HostIp -ne '127.0.0.1' -or $bindings[0].HostPort -notmatch '^\d{1,5}$') { throw 'Unexpected RabbitMQ port mapping' }
    $rabbitPort = [int]$bindings[0].HostPort
    if ($rabbitPort -lt 1 -or $rabbitPort -gt 65535) { throw 'Invalid RabbitMQ port' }
    Write-Host "OK: isolated RabbitMQ host port $rabbitPort"
    $stage = 'tests'
    # Only generated, disposable credentials are passed to this runner.
    & node (Join-Path $PSScriptRoot 'ai-journey-integration.mjs') --root $root --port $port --replica $rs --rabbit-port $rabbitPort --rabbit-user $rabbitUser --rabbit-pass $rabbitPass --report $report --python $Python
    $exit = $LASTEXITCODE
    if (!(Test-Path (Join-Path $report 'report.json'))) { throw 'Node runner exited without a report; inspect logs' }
  } finally { Pop-Location }
} catch {
  $exit = 1
  Write-Host "BLOCKED stage=$stage : $($_.Exception.Message)"
  if ($created) {
    try {
      $owned = Get-OwnedContainer
      $logs = Invoke-DockerCapture -Arguments @('logs', '--tail', '60', $owned.Id)
      $logs.Text | Set-Content -Encoding UTF8 (Join-Path $report 'docker-mongo.log')
      Write-Host "MongoDB diagnostics: $(Join-Path $report 'docker-mongo.log')"
    } catch { Write-Warning "Could not collect test container diagnostics: $($_.Exception.Message)" }
  }
  if (!(Test-Path (Join-Path $report 'report.json'))) {
    @{status='BLOCKED';stage=$stage;detail=$_.Exception.Message;container=$name} | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $report 'report.json')
    Import-Csv (Join-Path $PSScriptRoot 'test-catalog.csv') | ForEach-Object { [pscustomobject]@{ id=$_.id; name=$_.name; status='SKIP'; detail="SETUP_BLOCKED:$stage"; durationMs=0 } } | Export-Csv -NoTypeInformation -Encoding UTF8 (Join-Path $report 'report.csv')
  }
} finally {
  if ($rabbitCreated) {
    try {
      $ownedRabbit = Get-OwnedContainer -ContainerName $rabbitName
      if ($exit -ne 0) {
        $rabbitLogs = Invoke-DockerCapture -Arguments @('logs','--tail','150',$ownedRabbit.Id)
        $rabbitLogs.Text.Replace($rabbitPass,'[REDACTED]') | Set-Content -Encoding UTF8 (Join-Path $report 'docker-rabbit.log')
        Write-Host "RabbitMQ diagnostics: $(Join-Path $report 'docker-rabbit.log')"
        # Safe metadata only; never inspect or print the contents of the cookie.
        @{ status=$ownedRabbit.State.Status; exitCode=$ownedRabbit.State.ExitCode; oomKilled=$ownedRabbit.State.OOMKilled } | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $report 'docker-rabbit-state.json')
        if ($ownedRabbit.State.Running) {
          $cookieInfo = Invoke-DockerCapture -Arguments @('exec','--user','0',$ownedRabbit.Id,'ls','-ld','/var/lib/rabbitmq','/var/lib/rabbitmq/.erlang.cookie')
          $cookieInfo.Text | Set-Content -Encoding UTF8 (Join-Path $report 'docker-rabbit-cookie-metadata.log')
        }
      }
      $removedRabbit = Invoke-DockerCapture -Arguments @('rm','-f','-v',$ownedRabbit.Id)
      if ($removedRabbit.Code -ne 0) { throw $removedRabbit.Text }
      Write-Host "OK: removed isolated container $rabbitName"
    } catch { Write-Warning "Rabbit cleanup failed or not authorized: $rabbitName"; $exit=1 }
  }
  if ($created) {
    try {
      $owned = Get-OwnedContainer
      # Inspect JSON, check both name and exact unique run label, remove by immutable ID.
      $removed = Invoke-DockerCapture -Arguments @('rm', '-f', '-v', $owned.Id)
      if ($removed.Code -ne 0) { throw $removed.Text }
      Write-Host "OK: removed isolated container $name"
    } catch { Write-Warning "Cleanup failed or not authorized: $name ($($_.Exception.Message))"; $exit=1 }
  }
  Write-Host "Report: $report"
}
exit $exit
