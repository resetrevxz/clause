$ErrorActionPreference = "Stop"

$HostName = "com.clause.opencode"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ManifestPath = Join-Path $ScriptDir "$HostName.json"
$RegPaths = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName",
  "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HostName"
)

foreach ($RegPath in $RegPaths) {
  if (Test-Path $RegPath) {
    Remove-Item -Path $RegPath -Recurse -Force
    Write-Host "Removed registry key: $RegPath" -ForegroundColor Green
  } else {
    Write-Host "Registry key not found: $RegPath" -ForegroundColor Yellow
  }
}

if (Test-Path $ManifestPath) {
  Remove-Item -Path $ManifestPath -Force
  Write-Host "Removed manifest file: $ManifestPath" -ForegroundColor Green
}

Write-Host "Clause OpenCode native bridge uninstalled cleanly." -ForegroundColor Green
