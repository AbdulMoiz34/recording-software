# Opens LQA Recorder in its own window (desktop / Start menu shortcut).
$ErrorActionPreference = 'SilentlyContinue'
$url = 'http://localhost:4000'

function Test-Up {
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 "$url/api/status").StatusCode -eq 200 } catch { $false }
}

if (-not (Test-Up)) {
  # the server should run on its own; if not, start it
  Start-ScheduledTask -TaskName 'LQA Recorder Server'
  for ($i = 0; $i -lt 60 -and -not (Test-Up); $i++) { Start-Sleep -Milliseconds 500 }
}

$app = "--app=$url/?v=$(Get-Random)"
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
            "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
            "$env:LocalAppData\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
          "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($chrome) { Start-Process $chrome -ArgumentList $app, '--window-size=1400,900' }
elseif ($edge) { Start-Process $edge -ArgumentList $app, '--window-size=1400,900' }
else { Start-Process "$url/" }
