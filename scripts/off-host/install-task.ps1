# Installs the laptop copy away from the host (BR-01) as the Windows task "AEGIS Backup - Copy Away From Host".
# It runs every two hours from 08:00 and at sign-in, catches up if the laptop was off, and never shows a window
# (conhost --headless: a window that is closed kills the job). It fetches once a day and puts any missing copy on
# Google Drive and on every plugged-in external disk that has an "AEGIS Backups" folder.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File install-task.ps1 [-Script <path to copy-off-host.ps1>]
param([string]$Script = (Join-Path $PSScriptRoot 'copy-off-host.ps1'))
$ErrorActionPreference = 'Stop'
# In the user's own folder, never AppData\Local: an app installed from the Store (the Claude app among them) writes
# AppData\Local into a private copy the Task Scheduler cannot see, and the task then ends at once, running nothing.
$home_ = Join-Path $HOME '.aegis'
New-Item -ItemType Directory -Force -Path $home_ | Out-Null
# The task runs its own copy of the script, so a branch switch in the code folder never changes what runs at night.
$installed = Join-Path $home_ 'copy-off-host.ps1'
Copy-Item -LiteralPath $Script -Destination $installed -Force
$name = 'AEGIS Backup - Copy Away From Host'
$action = New-ScheduledTaskAction -Execute 'conhost.exe' `
  -Argument "--headless powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$installed`""
$every2h = New-ScheduledTaskTrigger -Once -At (Get-Date -Hour 8 -Minute 0 -Second 0) -RepetitionInterval (New-TimeSpan -Hours 2) -RepetitionDuration (New-TimeSpan -Days 3650)
$logon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $name -Action $action -Trigger @($every2h, $logon) -Settings $settings `
  -Description 'AEGIS BR-01: fetches the newest backup from live AEGIS once a day, checks it, keeps it in F:\AEGIS Backups, and copies it to Google Drive (My Drive\AEGIS Backups) and to any external disk with an AEGIS Backups folder. Log: F:\AEGIS Backups\copy-log.txt' `
  -Force | Out-Null
"Installed: $name, running $installed"
