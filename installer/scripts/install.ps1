# LQA Recorder installer - run through INSTALL.bat (as administrator).
# Installs or updates LQA Recorder in C:\LQARecorder. Settings (data\) and recordings are never touched.
param([string]$Source = (Split-Path -Parent $PSScriptRoot))

$ErrorActionPreference = 'Stop'
$Dest = 'C:\LQARecorder'
$TaskName = 'LQA Recorder Server'
$Source = (Resolve-Path $Source).Path.TrimEnd('\')
$version = (Get-Content "$Source\app\package.json" -Raw | ConvertFrom-Json).version

function Step($text) { Write-Host ''; Write-Host "  > $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "    $text" -ForegroundColor Green }
function Warn($text) { Write-Host "    $text" -ForegroundColor Yellow }

Write-Host ''
Write-Host "  LQA RECORDER $version - installation" -ForegroundColor White
Write-Host '  ------------------------------------'

# Windows 10/11 64-bit only
if (-not [Environment]::Is64BitOperatingSystem) { throw 'LQA Recorder needs 64-bit Windows 10 or 11.' }
if ([Environment]::OSVersion.Version.Major -lt 10) { throw 'LQA Recorder needs Windows 10 or 11.' }

$updating = Test-Path "$Dest\app\server\index.js"
if ($updating) { Warn 'LQA Recorder is already installed: it will be updated. Settings and recordings are kept.' }

try {
  # 1. Stop the running server (update)
  Step 'Stopping the running server (if any)'
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ExecutablePath -like "$Dest\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*run-server.cmd*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
  Ok 'Done'

  # 1b. Earlier name (Taleem Lens, C:\TaleemLens): remove its task, firewall rule and shortcuts,
  #     and keep its settings. The old folder is left for the administrator to delete.
  $old = 'C:\TaleemLens'
  if (Get-ScheduledTask -TaskName 'Taleem Lens Server' -ErrorAction SilentlyContinue) {
    Step 'Replacing the earlier version (Taleem Lens)'
    Stop-ScheduledTask -TaskName 'Taleem Lens Server' -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName 'Taleem Lens Server' -Confirm:$false -ErrorAction SilentlyContinue
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.ExecutablePath -like "$old\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-NetFirewallRule -DisplayName 'Taleem Lens*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    Remove-Item "$env:Public\Desktop\Taleem Lens.lnk", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Taleem Lens.lnk" -ErrorAction SilentlyContinue
    if ((Test-Path "$old\data\settings.json") -and -not (Test-Path "$Dest\data\settings.json")) {
      New-Item -ItemType Directory -Force -Path "$Dest\data" | Out-Null
      Copy-Item "$old\data\*" "$Dest\data" -Recurse -Force
      Ok "Settings kept. You can delete $old once LQA Recorder works."
    } else { Ok "Done. You can delete $old." }
  }

  # 2. Copy the program (data\ is never replaced)
  Step "Copying the program to $Dest"
  New-Item -ItemType Directory -Force -Path $Dest, "$Dest\data" | Out-Null
  foreach ($part in 'app', 'node', 'scripts', 'docs') {
    if (Test-Path "$Source\$part") {
      # /R:3 /W:2: a locked file (antivirus, a program still running) is retried 3 times, 2 s apart,
      # then reported. (robocopy's default is 1 million retries 30 s apart: the install looked frozen.)
      Write-Host "    $part..."
      robocopy "$Source\$part" "$Dest\$part" /MIR /R:3 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "Copy failed for $part (robocopy code $LASTEXITCODE): a file may be locked. Close LQA Recorder windows, wait a minute (antivirus scan) and run INSTALL.bat again." }
    }
  }
  foreach ($f in 'INSTALL.bat', 'UNINSTALL.bat', 'RESET-ADMIN.bat', 'README.txt', 'lqa-recorder.ico') {
    if (Test-Path "$Source\$f") { Copy-Item "$Source\$f" "$Dest\$f" -Force }
  }
  Ok 'Done'

  # 2b. Only administrators may change the program (it runs as SYSTEM), and only they may read
  #     data\ (settings, keys). By default a folder under C:\ lets every user modify it.
  #     SIDs, not names: they are the same in every Windows language.
  Step 'Protecting the program folder'
  icacls $Dest /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' /T /C /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not set the permissions of $Dest (icacls code $LASTEXITCODE)" }
  icacls "$Dest\data" /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /T /C /Q | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Could not set the permissions of $Dest\data (icacls code $LASTEXITCODE)" }
  Ok 'Done'

  # 3. Start automatically with Windows, even on battery, even before anyone signs in
  Step 'Starting the server automatically with Windows'
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$Dest\scripts\run-server.cmd`"" -WorkingDirectory $Dest
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'LQA Recorder classroom recording server' -Force | Out-Null
  Ok 'Done'

  # 4. Let the Chromebooks reach this laptop on the school network
  Step 'Opening the network ports for the Chromebooks (4000, 4443)'
  Get-NetFirewallRule -DisplayName 'LQA Recorder*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName 'LQA Recorder (school network)' -Direction Inbound -Protocol TCP -LocalPort 4000, 4443 `
    -Action Allow -Profile Private, Domain | Out-Null
  Ok 'Done'
  $public = Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' }
  foreach ($n in $public) {
    Warn "The network '$($n.Name)' is set as PUBLIC: Chromebooks cannot reach this laptop on a public network."
    $answer = Read-Host "    Is '$($n.Name)' the school network? Set it as PRIVATE now? (Y/N)"
    if ($answer -match '^[YyOo]') {
      Set-NetConnectionProfile -InterfaceIndex $n.InterfaceIndex -NetworkCategory Private
      Ok "'$($n.Name)' is now a private network."
    } else {
      Warn 'Not changed. See the Installation guide, section "Network", if Chromebooks cannot connect.'
    }
  }

  # 5. The laptop is a server: never sleep, keep working with the lid closed
  Step 'Keeping the laptop awake (it is now the school server)'
  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change standby-timeout-dc 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-dc 0 | Out-Null
  powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 | Out-Null
  powercfg /setdcvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 | Out-Null
  # The recordings drive must never be switched off: no disk sleep, no USB power saving
  # (Windows otherwise cuts power to an idle USB drive, and it looks unplugged for a moment).
  powercfg /change disk-timeout-ac 0 | Out-Null
  powercfg /change disk-timeout-dc 0 | Out-Null
  $usb = '2a737441-1930-4402-8d77-b2bebba308a3'; $suspend = '48e6b7a6-50f5-4782-a5d4-53bb8f07e226'
  powercfg /setacvalueindex SCHEME_CURRENT $usb $suspend 0 | Out-Null
  powercfg /setdcvalueindex SCHEME_CURRENT $usb $suspend 0 | Out-Null
  powercfg /setactive SCHEME_CURRENT | Out-Null
  Ok 'Sleep disabled; closing the lid does nothing; the USB drive stays powered.'

  # 6. Shortcuts for everyone on this laptop
  Step 'Creating the LQA Recorder shortcuts'
  $shell = New-Object -ComObject WScript.Shell
  $targets = @("$env:Public\Desktop\LQA Recorder.lnk", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\LQA Recorder.lnk")
  foreach ($t in $targets) {
    $lnk = $shell.CreateShortcut($t)
    $lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $lnk.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Dest\scripts\open.ps1`""
    $lnk.WorkingDirectory = $Dest
    $lnk.IconLocation = "$Dest\lqa-recorder.ico,0"
    $lnk.WindowStyle = 7
    $lnk.Description = 'LQA Recorder - classroom recording'
    $lnk.Save()
  }
  Ok 'Desktop and Start menu shortcut: "LQA Recorder"'

  # 7. Check, start, and show the reason if it does not start
  Step 'Checking LQA Recorder (Node.js, libraries, settings, certificates)'
  $env:LQA_DATA = "$Dest\data"
  # Node prints a harmless SQLite note on stderr: with 'Stop', PowerShell 5 would treat it as a failure
  $ErrorActionPreference = 'Continue'
  $check = & "$Dest\node\node.exe" "$Dest\app\server\index.js" --check 2>&1 | Out-String
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($code -ne 0) {
    Write-Host $check -ForegroundColor Red
    throw 'The check failed: the reason is printed just above.'
  }
  Ok ($check.Trim() -split "`n" | Select-String 'CHECK OK' | Select-Object -First 1)

  Step 'Starting LQA Recorder'
  Start-ScheduledTask -TaskName $TaskName
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    Write-Host -NoNewline '.'
    try { $up = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 'http://localhost:4000/api/status').StatusCode -eq 200 } catch { Start-Sleep -Seconds 1 }
  }
  Write-Host ''
  if (-not $up) {
    Write-Host '    The server did not answer within 60 seconds. Its last messages:' -ForegroundColor Yellow
    if (Test-Path "$Dest\data\server-console.log") { Get-Content "$Dest\data\server-console.log" -Tail 25 | ForEach-Object { Write-Host "      $_" } }
    else { Write-Host '      (no log: the scheduled task did not start; see Task Scheduler -> LQA Recorder Server)' }
    throw 'The server did not start: the reason is printed just above.'
  }
  Ok 'The server is running.'

  "$(Get-Date -Format s) installed $version from $Source" | Add-Content "$Dest\data\install.log"
  Write-Host ''
  Write-Host '  ======================================================' -ForegroundColor Green
  Write-Host "   LQA Recorder $version is installed." -ForegroundColor Green
  if ($updating) { Write-Host '   Update complete: your settings and recordings are unchanged.' -ForegroundColor Green }
  else { Write-Host '   LQA Recorder opens now: follow the setup (about 5 minutes).' -ForegroundColor Green }
  Write-Host '  ======================================================' -ForegroundColor Green
  Start-Process powershell -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Dest\scripts\open.ps1`""
}
catch {
  Write-Host ''
  Write-Host "  INSTALLATION FAILED: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host '  Nothing was deleted. Send a photo of this window to your LQA Recorder contact.' -ForegroundColor Red
  "$(Get-Date -Format s) FAILED $version : $($_.Exception.Message)" | Add-Content "$Dest\data\install.log" -ErrorAction SilentlyContinue
  exit 1
}

