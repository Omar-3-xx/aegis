# BR-01: the copy away from the host, run by the laptop (docs/operations.md, "The copy away from the host").
#
# A run looks for the newest backup until it keeps the one taken today: the host takes it after midnight, so a run just
# before it finds only yesterday's and the next run fetches the new one. Before a fetch it has AEGIS check that its audit chain still reaches the head of the newest copy kept here (B3: a
# chain rebuilt on the host no longer does), and stops if it does not. Then it fetches the newest backup from live AEGIS over ssh (scripts/backup-out.ts, as one ZIP), checks the
# database and every file against the manifest, keeps it in $Folder, and only then records in AEGIS that the backup
# is kept away from the host. Every run it also puts any copy that is missing into:
#   - Google Drive: <the Google Drive disk>\My Drive\AEGIS Backups (Google Drive for desktop uploads it), and
#   - every external disk plugged in that has a folder "AEGIS Backups" at its top (only those: a stranger's USB stick
#     never receives a copy).
# Nothing is ever deleted. Each run writes one line, "[time] OK|FAIL ...", to $Folder\copy-log.txt.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File copy-off-host.ps1
#   ... -LocalApp <app folder> -LocalData <data folder> -Folder <out> -SpreadTo <folder>   (a rehearsal on this computer)
param(
  [string]$Target = 'a8b13d44-be3e-4b1d-bb21-95f11130f897@ssh.railway.com',
  [string]$Key = (Join-Path $HOME '.ssh\railway_phoenix_ed25519'),
  [string]$Folder = 'F:\AEGIS Backups',
  [string]$LocalApp = '',
  [string]$LocalData = '',
  [string[]]$SpreadTo = @()   # for a rehearsal: these folders instead of Google Drive and the external disks
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
New-Item -ItemType Directory -Force -Path $Folder | Out-Null
$log = Join-Path $Folder 'copy-log.txt'
$cairo = [TimeZoneInfo]::FindSystemTimeZoneById('Egypt Standard Time')
function Now-Cairo { [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $cairo) }
function Write-Log([string]$state, [string]$text) {
  Add-Content -Path $log -Value ("[{0:yyyy-MM-dd HH:mm} Cairo] {1} {2}" -f (Now-Cairo), $state, $text) -Encoding UTF8
}

function Invoke-Host([string]$command) {
  # Runs one command where AEGIS lives and returns its standard output as text. Binary never crosses the wire:
  # the archive comes back as base64, and its checksums are checked after.
  $in = [IO.Path]::GetTempFileName(); $out = [IO.Path]::GetTempFileName(); $err = [IO.Path]::GetTempFileName()
  try {
    if ($LocalApp) {
      # A rehearsal: the same command, in Git's bash, against a store on this computer.
      Set-Content -Path $in -Value ("cd '{0}' && export AEGIS_DATA_DIR='{1}' && {2}" -f ($LocalApp -replace '\\', '/'), ($LocalData -replace '\\', '/'), $command) -Encoding ASCII -NoNewline
      $p = Start-Process -FilePath 'C:\Program Files\Git\bin\bash.exe' -ArgumentList '-s' -NoNewWindow -Wait -PassThru `
        -RedirectStandardInput $in -RedirectStandardOutput $out -RedirectStandardError $err
    } else {
      Set-Content -Path $in -Value "cd /app && $command" -Encoding ASCII -NoNewline
      $ssh = @('C:\Program Files\Git\usr\bin\ssh.exe', "$env:WINDIR\System32\OpenSSH\ssh.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
      if (-not $ssh) { throw 'No ssh program was found.' }
      $p = Start-Process -FilePath $ssh -NoNewWindow -Wait -PassThru -RedirectStandardInput $in -RedirectStandardOutput $out -RedirectStandardError $err -ArgumentList @(
        '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=30',
        '-i', "`"$Key`"", $Target, 'bash -s')
    }
    $text = [IO.File]::ReadAllText($out)
    if ($p.ExitCode -ne 0) { throw ("exit {0}: {1}" -f $p.ExitCode, ([IO.File]::ReadAllText($err)).Trim()) }
    return $text
  } finally {
    Remove-Item -LiteralPath $in, $out, $err -Force -ErrorAction SilentlyContinue
  }
}

function Get-Sha256([byte[]]$bytes) {
  $h = [Security.Cryptography.SHA256]::Create()
  try { return (($h.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') }) -join '') } finally { $h.Dispose() }
}

function Read-Entry($zip, [string]$name) {
  $e = $zip.GetEntry($name)
  if (-not $e) { return $null }
  $s = $e.Open(); $m = New-Object IO.MemoryStream
  try { $s.CopyTo($m); return ,$m.ToArray() } finally { $s.Dispose(); $m.Dispose() }
}

# Checks a whole-system copy against its own manifest and returns the manifest.
function Test-Archive([string]$path) {
  $zip = [IO.Compression.ZipFile]::OpenRead($path)
  try {
    $manifestBytes = Read-Entry $zip 'manifest.json'
    $db = Read-Entry $zip 'aegis.db'
    if (-not $manifestBytes -or -not $db) { throw 'the database or its manifest is missing from the copy' }
    $manifest = [Text.Encoding]::UTF8.GetString($manifestBytes) | ConvertFrom-Json
    if ((Get-Sha256 $db) -ne $manifest.dbSha256) { throw 'the database does not match its checksum' }
    foreach ($f in @($manifest.files)) {
      $bytes = Read-Entry $zip ("files/" + $f.sha256)
      if (-not $bytes -or (Get-Sha256 $bytes) -ne $f.sha256) { throw ("file {0} is missing or changed" -f $f.sha256.Substring(0, 12)) }
    }
    return $manifest
  } finally { $zip.Dispose() }
}

# The chain head a kept copy recorded: its record number and hash, checked before they go into a command.
function Get-ChainHead([string]$path) {
  $zip = [IO.Compression.ZipFile]::OpenRead($path)
  try {
    $bytes = Read-Entry $zip 'manifest.json'
    if (-not $bytes) { return $null }
    $head = ([Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json).chainHead
    if (-not $head -or "$($head.seq)" -notmatch '^\d+$' -or "$($head.hash)" -notmatch '^[0-9a-f]{64}$') { return $null }
    return $head
  } finally { $zip.Dispose() }
}

# The Cairo day a backup was taken, from its name: aegis-<date>-<time>, in UTC.
function Get-TakenDay([string]$name) {
  if ($name -notmatch 'aegis-(\d{8}-\d{6})') { return '' }
  $utc = [DateTime]::ParseExact($Matches[1], 'yyyyMMdd-HHmmss', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AssumeUniversal -bor [Globalization.DateTimeStyles]::AdjustToUniversal)
  return [TimeZoneInfo]::ConvertTimeFromUtc($utc, $cairo).ToString('yyyy-MM-dd')
}

function Get-Destinations {
  if ($SpreadTo.Count) { return $SpreadTo | ForEach-Object { New-Item -ItemType Directory -Force -Path $_ | Out-Null; [pscustomobject]@{ Name = $_; Path = $_ } } }
  $out = @()
  # Google Drive for desktop's disk is missing from Get-Volume; the logical-disk list names it.
  $drive = Get-CimInstance Win32_LogicalDisk -ErrorAction SilentlyContinue | Where-Object { $_.VolumeName -eq 'Google Drive' } |
    ForEach-Object { "$($_.DeviceID)\My Drive" } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($drive) {
    $d = Join-Path $drive 'AEGIS Backups'
    New-Item -ItemType Directory -Force -Path $d | Out-Null
    $out += [pscustomobject]@{ Name = 'Google Drive'; Path = $d }
  }
  $usb = @()
  $usb += Get-Disk -ErrorAction SilentlyContinue | Where-Object { $_.BusType -eq 'USB' } | Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object { [string]$_.DriveLetter }
  $usb += Get-CimInstance Win32_LogicalDisk -Filter 'DriveType = 2' -ErrorAction SilentlyContinue | ForEach-Object { $_.DeviceID.TrimEnd(':') }
  foreach ($letter in ($usb | Sort-Object -Unique)) {
    $d = "${letter}:\AEGIS Backups"
    if (Test-Path -LiteralPath $d) { $out += [pscustomobject]@{ Name = "external disk $letter"; Path = $d } }
  }
  return $out
}

try {
  $done = @()
  $fetched = $null
  $reachedNames = @()
  $todayCairo = (Now-Cairo).ToString('yyyy-MM-dd')
  # A copy is named after its backup and the Cairo day that backup was taken.
  $kept = @(Get-ChildItem -LiteralPath $Folder -Filter 'AEGIS whole system *.zip' | ForEach-Object { if ($_.Name -match '\((.+)\)\.zip$') { $Matches[1] } })
  $onHost = $null
  if (-not ($kept | Where-Object { (Get-TakenDay $_) -eq $todayCairo })) {
    $onHost = (Invoke-Host 'node scripts/backup-out.ts --newest').Trim()
  }
  if ($onHost -and $kept -notcontains $onHost) {
    # B3: nothing is fetched from a host whose chain no longer reaches the newest copy kept here (exit 1 stops the run).
    $newest = Get-ChildItem -LiteralPath $Folder -Filter 'AEGIS whole system *.zip' | Sort-Object Name -Descending | Select-Object -First 1
    $head = if ($newest) { Get-ChainHead $newest.FullName } else { $null }
    if ($head) {
      Invoke-Host ("node scripts/backup-out.ts --anchor {0} {1} 'the laptop'" -f $head.seq, $head.hash) | Out-Null
      $done += "the chain on the host still reaches record $($head.seq) of $($newest.Name)"
    }
    $b64 = (Invoke-Host 'node scripts/backup-out.ts | base64 -w0').Trim()
    $bytes = [Convert]::FromBase64String($b64)
    $incoming = Join-Path $Folder '.incoming.zip'
    [IO.File]::WriteAllBytes($incoming, $bytes)
    $manifest = Test-Archive $incoming
    $sha = Get-Sha256 $bytes
    $name = "AEGIS whole system $(Get-TakenDay $manifest.name) ($($manifest.name)).zip"
    Move-Item -LiteralPath $incoming -Destination (Join-Path $Folder $name) -Force
    $fetched = [pscustomobject]@{ Backup = $manifest.name; Sha = $sha; Name = $name }
    $done += "fetched and checked $name ($([math]::Round($bytes.Length / 1MB, 1)) MB; $(@($manifest.files).Count) files)"
  }
  foreach ($dest in Get-Destinations) {
    $copied = 0
    foreach ($zip in Get-ChildItem -LiteralPath $Folder -Filter 'AEGIS whole system *.zip') {
      $to = Join-Path $dest.Path $zip.Name
      if (Test-Path -LiteralPath $to) { continue }
      Copy-Item -LiteralPath $zip.FullName -Destination $to
      if ((Get-Item -LiteralPath $to).Length -ne $zip.Length) { throw "the copy on $($dest.Name) is incomplete: $($zip.Name)" }
      $copied += 1
    }
    if ($copied) { $done += "$copied copied to $($dest.Name)" }
    if ($fetched -and (Test-Path -LiteralPath (Join-Path $dest.Path $fetched.Name))) { $reachedNames += $dest.Name }
  }
  if ($fetched) {
    # Recorded in AEGIS only now, naming the places the copy really reached.
    $reached = @($Folder) + @($reachedNames)
    Invoke-Host ("node scripts/backup-out.ts --checked {0} {1} '{2}'" -f $fetched.Backup, $fetched.Sha, (("the laptop: " + ($reached -join ', ')) -replace '[^A-Za-z0-9 ().,:\\-]', '')) | Out-Null
  }
  Write-Log 'OK' ($(if ($done) { $done -join '; ' } else { 'nothing new' }))
} catch {
  Write-Log 'FAIL' $_.Exception.Message
  Remove-Item -LiteralPath (Join-Path $Folder '.incoming.zip') -Force -ErrorAction SilentlyContinue
  exit 1
}
