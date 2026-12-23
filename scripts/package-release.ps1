param(
  [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ManifestPath = Join-Path $RepoRoot "manifest.json"

if (-not (Test-Path -Path $ManifestPath -PathType Leaf)) {
  throw "manifest.json not found at $ManifestPath"
}

$manifest = Get-Content -Path $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($manifest.version)) {
  throw "manifest.json is missing a valid 'version' field."
}
$Version = $manifest.version.Trim()

if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $RepoRoot "dist"
}
if (-not (Test-Path -Path $OutDir -PathType Container)) {
  New-Item -Path $OutDir -ItemType Directory -Force | Out-Null
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Add-FileToZip {
  param(
    [System.IO.Compression.ZipArchive]$Archive,
    [string]$FilePath,
    [string]$EntryName
  )
  $normalized = $EntryName.Replace("\", "/").TrimStart("/")
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
    $Archive,
    $FilePath,
    $normalized,
    [System.IO.Compression.CompressionLevel]::Optimal
  ) | Out-Null
}

function Add-DirectoryToZip {
  param(
    [System.IO.Compression.ZipArchive]$Archive,
    [string]$SourceDir,
    [string]$Prefix = "",
    [string[]]$ExcludeFileNames = @()
  )
  if (-not (Test-Path -Path $SourceDir -PathType Container)) {
    return
  }
  $resolvedBase = (Resolve-Path -Path $SourceDir).Path.TrimEnd("\")
  $files = Get-ChildItem -Path $resolvedBase -Recurse -File
  foreach ($file in $files) {
    if ($ExcludeFileNames -contains $file.Name) {
      continue
    }
    $relPath = $file.FullName.Substring($resolvedBase.Length).TrimStart("\")
    if ([string]::IsNullOrEmpty($Prefix)) {
      $entryName = $relPath
    } else {
      $entryName = "$Prefix/$relPath"
    }
    Add-FileToZip -Archive $Archive -FilePath $file.FullName -EntryName $entryName
  }
}

# 1. Chrome Web Store extension archive (manifest.json at zip root)
$CwsZip = Join-Path $OutDir "clause-cws-v$Version.zip"
if (Test-Path -Path $CwsZip) {
  Remove-Item -Path $CwsZip -Force
}

$cwsArchive = [System.IO.Compression.ZipFile]::Open($CwsZip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Add-FileToZip -Archive $cwsArchive -FilePath $ManifestPath -EntryName "manifest.json"
  foreach ($dirName in @("icons", "assets", "src")) {
    Add-DirectoryToZip -Archive $cwsArchive -SourceDir (Join-Path $RepoRoot $dirName) -Prefix $dirName
  }
  foreach ($fileName in @("LICENSE", "README.md", "PRIVACY.md")) {
    $candidate = Join-Path $RepoRoot $fileName
    if (Test-Path -Path $candidate -PathType Leaf) {
      Add-FileToZip -Archive $cwsArchive -FilePath $candidate -EntryName $fileName
    }
  }
} finally {
  $cwsArchive.Dispose()
}

# 2. Native host companion archive (contents of native-host/, excluding local generated manifest)
$HostZip = Join-Path $OutDir "clause-native-host-v$Version.zip"
if (Test-Path -Path $HostZip) {
  Remove-Item -Path $HostZip -Force
}

$hostDir = Join-Path $RepoRoot "native-host"
if (-not (Test-Path -Path $hostDir -PathType Container)) {
  throw "native-host directory not found at $hostDir"
}

$hostArchive = [System.IO.Compression.ZipFile]::Open($HostZip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Add-DirectoryToZip -Archive $hostArchive -SourceDir $hostDir -Prefix "" -ExcludeFileNames @("com.clause.opencode.json")
} finally {
  $hostArchive.Dispose()
}

Write-Host "Built release archives for Clause v${Version}:" -ForegroundColor Green
foreach ($zip in @($CwsZip, $HostZip)) {
  $info = Get-Item -Path $zip
  $sizeKb = [Math]::Round($info.Length / 1KB, 1)
  Write-Host "  $($info.FullName) ($sizeKb KB)"
}
