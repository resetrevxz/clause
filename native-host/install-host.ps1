param(
  [string]$ExtensionId = ""
)

$ErrorActionPreference = "Stop"

$HostName = "com.clause.opencode"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RunHostCmd = Join-Path $ScriptDir "run-host.cmd"
$ManifestPath = Join-Path $ScriptDir "$HostName.json"

if (-not (Test-Path $RunHostCmd)) {
  throw "Could not find $RunHostCmd"
}

if ([string]::IsNullOrWhiteSpace($ExtensionId)) {
  Write-Host "Open chrome://extensions, enable Developer Mode, load the 'clause-extension' folder, and copy its 32-letter Extension ID." -ForegroundColor Cyan
  $ExtensionId = Read-Host "Paste your Clause Chrome Extension ID"
}

$ExtensionId = $ExtensionId.Trim().ToLower()
if ($ExtensionId -notmatch "^[a-p]{32}$") {
  throw "Invalid Chrome Extension ID '$ExtensionId'. Expected 32 lowercase letters (a-p), e.g. from chrome://extensions."
}

$manifestObj = [ordered]@{
  name            = $HostName
  description     = "Clause on-demand OpenCode CLI bridge (0 MB idle RAM)"
  path            = $RunHostCmd
  type            = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}

$jsonText = $manifestObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($ManifestPath, $jsonText, (New-Object System.Text.UTF8Encoding($false)))

# Chromium browsers read native messaging hosts from per-browser HKCU keys.
# Chrome is always registered (existing behaviour); Edge and Brave are added
# only when their browser settings key already exists on this machine.
$Browsers = @(
  @{
    Name     = "Chrome"
    RegPath  = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
    Parent   = "HKCU:\Software\Google\Chrome"
    Always   = $true
  },
  @{
    Name     = "Edge"
    RegPath  = "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
    Parent   = "HKCU:\Software\Microsoft\Edge"
    Always   = $false
  },
  @{
    Name     = "Brave"
    RegPath  = "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HostName"
    Parent   = "HKCU:\Software\BraveSoftware\Brave-Browser"
    Always   = $false
  }
)

$Registered = @()
foreach ($Browser in $Browsers) {
  if (-not $Browser.Always) {
    if (-not (Test-Path -LiteralPath $Browser.Parent)) {
      continue
    }
  }
  New-Item -Path $Browser.RegPath -Force | Out-Null
  Set-ItemProperty -Path $Browser.RegPath -Name "(default)" -Value $ManifestPath
  $Registered += "$($Browser.Name): $($Browser.RegPath)"
}

Write-Host ""
Write-Host "Registered Native Messaging Host (HKCU — no admin required):" -ForegroundColor Green
foreach ($Line in $Registered) {
  Write-Host "  Registry : $Line"
}
Write-Host "  Manifest : $ManifestPath"
Write-Host "  Origin   : chrome-extension://$ExtensionId/"
Write-Host ""
Write-Host "Running self-test (ping)..." -ForegroundColor Cyan

function Resolve-NodePath {
  $onPath = Get-Command node -ErrorAction SilentlyContinue
  if ($onPath -and $onPath.Source -and (Test-Path -LiteralPath $onPath.Source)) {
    return $onPath.Source
  }
  $candidates = @()
  if ($env:NVM_SYMLINK) { $candidates += (Join-Path $env:NVM_SYMLINK "node.exe") }
  if ($env:VOLTA_HOME) { $candidates += (Join-Path $env:VOLTA_HOME "bin\node.exe") }
  if ($env:USERPROFILE) { $candidates += (Join-Path $env:USERPROFILE "scoop\shims\node.exe") }
  $candidates += "C:\Program Files\nodejs\node.exe"
  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }
  return $null
}

$nodePath = Resolve-NodePath
if (-not $nodePath) {
  throw "Node.js was not found on PATH or in common install locations."
}

$testCode = @"
import { spawn } from 'node:child_process';
const child = spawn('cmd.exe', ['/c', process.argv[1]], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
const msg = Buffer.from(JSON.stringify({ action: 'ping' }), 'utf8');
const hdr = Buffer.alloc(4); hdr.writeUInt32LE(msg.length, 0);
const chunks = [];
child.stdout.on('data', (d) => chunks.push(d));
child.on('close', () => {
  const buf = Buffer.concat(chunks);
  if (buf.length < 4) { console.error('No response from host'); process.exit(1); }
  const len = buf.readUInt32LE(0);
  const res = JSON.parse(buf.subarray(4, 4 + len).toString('utf8'));
  console.log(JSON.stringify(res));
  process.exit(res.ok ? 0 : 1);
});
child.stdin.write(Buffer.concat([hdr, msg]));
child.stdin.end();
"@

$out = & $nodePath --input-type=module -e $testCode $RunHostCmd
if ($LASTEXITCODE -ne 0) {
  throw "Self-test failed: $out"
}

Write-Host "Self-test PASSED: $out" -ForegroundColor Green
Write-Host "Open Clause in Chrome, Edge, or Brave and click 'Re-check' in Settings. Idle RAM usage: 0 MB." -ForegroundColor Green
