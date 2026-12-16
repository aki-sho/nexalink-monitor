[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Directory,
  [Parameter(Mandatory)][string]$Version,
  [Parameter(Mandatory)][string]$Thumbprint,
  [switch]$SelfSigned
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-signing.ps1')
if ($Version -notmatch '^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$') { throw 'Invalid version' }
$folder = (Resolve-Path -LiteralPath $Directory).Path
$suffix = if ($SelfSigned) { '-SelfSigned' } else { '' }
$prefix = "NexaLink-Monitor-Portable-$Version$suffix"
$exeName = "$prefix.exe"
$setupName = "NexaLink-Monitor-Setup-$Version$suffix.exe"
foreach ($name in @($exeName,$setupName,"$prefix.zip")) {
  $file = Join-Path $folder $name
  $hash = Get-ReleaseSha256 -LiteralPath $file
  if ((Get-Content -LiteralPath "$file.sha256" -Raw).Trim() -ne "$hash  $name") {
    throw "Checksum mismatch for $name"
  }
  if ($name.EndsWith('.exe')) {
    Assert-ReleaseSignature -LiteralPath $file -Thumbprint $Thumbprint -SelfSigned:$SelfSigned -RequireTimestamp | Out-Null
  }
}
$exe = Join-Path $folder $exeName
if ((Get-Item -LiteralPath $exe).VersionInfo.ProductVersion -ne $Version) {
  throw 'Portable file version differs from application version.'
}
$target = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\src-tauri\target')).Path
$qaName = 'package-test-' + [Guid]::NewGuid().ToString('N')
$qa = Join-Path $target $qaName
New-Item -ItemType Directory -Path $qa | Out-Null
try {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::OpenRead((Join-Path $folder "$prefix.zip"))
  $copy = Join-Path $qa $exeName
  try {
    $required = @($exeName, 'README.txt', 'LICENSE', 'SIGNING.txt', "NexaLink-Monitor-Signing-$Version$suffix.cer")
    foreach ($entry in $archive.Entries) {
      $leaf = $entry.FullName.Replace('\','/')
      if ($leaf -eq "$prefix/") { continue }
      if ($entry.Name -notin $required -or $leaf -ne "$prefix/$($entry.Name)") {
        throw "Unexpected ZIP entry: $leaf"
      }
      if ($entry.Name -eq $exeName) {
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $copy, $false)
      }
      $required = @($required | Where-Object { $_ -ne $entry.Name })
    }
    if ($required.Count) { throw "Missing ZIP entries: $required" }
  } finally {
    $archive.Dispose()
  }
  if ((Get-ReleaseSha256 -LiteralPath $copy) -ne (Get-ReleaseSha256 -LiteralPath $exe)) {
    throw 'The portable EXE in the ZIP does not match the signed EXE.'
  }
  $process = Start-Process -FilePath $copy -ArgumentList '--self-test' -WorkingDirectory $qa -WindowStyle Hidden -PassThru
  try {
    if (-not $process.WaitForExit(45000)) { throw 'WebView2 initialization or dashboard self-test timed out.' }
    if ($process.ExitCode -ne 0) { throw "Dashboard self-test failed with code $($process.ExitCode)" }
    $settings = Join-Path $qa 'NexaLink-Monitor-PortableData\config\settings.json'
    if ((Get-Content -LiteralPath $settings -Raw | ConvertFrom-Json).version -ne $Version) {
      throw 'Portable data initialization failed.'
    }
  } finally {
    if (-not $process.HasExited) { Stop-Process -Id $process.Id }
  }
  Write-Output 'PASS: signatures, hashes, ZIP contents, version, isolated WebView2 launch and live dashboard.'
} finally {
  $resolved = (Resolve-Path -LiteralPath $qa).Path
  if ($resolved -ne (Join-Path $target $qaName) -or (Get-Item -LiteralPath $resolved -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Unexpected package test directory.'
  }
  for ($attempt=0; $attempt -lt 8; $attempt++) {
    try { Remove-Item -LiteralPath $resolved -Force -Recurse; break }
    catch { if ($attempt -ge 7) { throw }; Start-Sleep -Milliseconds 500 }
  }
}
