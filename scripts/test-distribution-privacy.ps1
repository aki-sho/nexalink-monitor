[CmdletBinding()]
param([Parameter(Mandatory)][string]$Directory)

$ErrorActionPreference = 'Stop'
# Scan the signed artifacts and uncompressed ZIP contents before publication.
# Do not log the matching data. Build logs can be public.
$address = [regex]'(?i)[a-z0-9_.%+-]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,24}\b'
$credential = [regex]'-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|github_pat_[a-zA-Z0-9_]{60,}|gh[pousr]_[a-zA-Z0-9]{36}'
$files = @(Get-ChildItem -LiteralPath $Directory -File -Recurse)
if (-not $files.Count) { throw 'No distribution files to check.' }

foreach ($file in $files) {
  $bytes = [IO.File]::ReadAllBytes($file.FullName)
  # Check ASCII / UTF-8 and UTF-16LE strings with either byte alignment.
  foreach ($offset in @(0, 1, 2)) {
    if ($offset -eq 0) {
      $text = [Text.Encoding]::ASCII.GetString($bytes)
    } else {
      $start = $offset - 1
      if ($bytes.Length -le $start) { continue }
      $text = [Text.Encoding]::Unicode.GetString($bytes, $start, $bytes.Length - $start)
    }
    if (($text.Contains('@') -and $address.IsMatch($text)) -or $credential.IsMatch($text)) {
      throw "Email address or credential marker in $($file.Name)"
    }
  }
}
Write-Output 'PASS: no email addresses or credential markers detected in distribution files.'
