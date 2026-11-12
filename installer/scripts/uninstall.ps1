# Removes Taleem Lens from this laptop. Recordings and settings are kept.
$ErrorActionPreference = 'Continue'
$Dest = 'C:\TaleemLens'
$TaskName = 'Taleem Lens Server'

Write-Host ''
Write-Host '  TALEEM LENS - uninstall' -ForegroundColor White
Write-Host '  The recordings (EDUCATION_SERVER) and the settings (C:\TaleemLens\data) are NOT deleted.'
$answer = Read-Host '  Remove the Taleem Lens program now? (Y/N)'
if ($answer -notmatch '^[YyOo]') { Write-Host '  Cancelled.'; exit 0 }

Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -like "$Dest\*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -like '*run-server.cmd*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Get-NetFirewallRule -DisplayName 'Taleem Lens*' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Remove-Item "$env:Public\Desktop\Taleem Lens.lnk", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Taleem Lens.lnk" -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
foreach ($part in 'app', 'node', 'scripts', 'docs') { Remove-Item "$Dest\$part" -Recurse -Force -ErrorAction SilentlyContinue }

Write-Host ''
Write-Host '  Taleem Lens is removed. Kept:' -ForegroundColor Green
Write-Host "   - settings: $Dest\data"
Write-Host '   - recordings: the EDUCATION_SERVER folder on your drive'
Write-Host '  Note: the power settings (no sleep) were left as they are.'
