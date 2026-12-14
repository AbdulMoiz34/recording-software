# Removes LQA Recorder from this laptop. Recordings and settings are kept.
$ErrorActionPreference = 'Continue'
$Dest = 'C:\LQARecorder'
$TaskName = 'LQA Recorder Server'

Write-Host ''
Write-Host '  LQA RECORDER - uninstall' -ForegroundColor White
Write-Host '  The recordings (EDUCATION_SERVER) and the settings (C:\LQARecorder\data) are NOT deleted.'
$answer = Read-Host '  Remove the LQA Recorder program now? (Y/N)'
if ($answer -notmatch '^[YyOo]') { Write-Host '  Cancelled.'; exit 0 }

Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -like "$Dest\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -like '*run-server.cmd*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-NetFirewallRule -DisplayName 'LQA Recorder*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Remove-Item "$env:Public\Desktop\LQA Recorder.lnk", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\LQA Recorder.lnk" -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
foreach ($part in 'app', 'node', 'scripts', 'docs') { Remove-Item "$Dest\$part" -Recurse -Force -ErrorAction SilentlyContinue }

Write-Host ''
Write-Host '  LQA Recorder is removed. Kept:' -ForegroundColor Green
Write-Host "   - settings: $Dest\data"
Write-Host '   - recordings: the EDUCATION_SERVER folder on your drive'
Write-Host '  Note: the power settings (no sleep) were left as they are.'
