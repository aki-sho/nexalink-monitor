[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$CertificateThumbprint,
  [Parameter(Mandatory)][string]$FilePath,
  [string]$TimestampUrl = 'http://timestamp.digicert.com',
  [switch]$SelfSigned
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'windows-signing.ps1')
$certificate = Get-ReleaseCertificate -Thumbprint $CertificateThumbprint
if (-not $SelfSigned -and $certificate.Subject -eq $certificate.Issuer) {
  throw 'Self-signed certificates require an explicitly labeled -SelfSigned build.'
}
if ($TimestampUrl -notmatch '^https?://') {
  throw 'An HTTP(S) timestamp server is required.'
}
# The timestamp service may return a signed file without a countersignature.
# Retry only this condition and always verify the final signer and timestamp.
for ($attempt = 1; $attempt -le 3; $attempt++) {
  $signature = Set-AuthenticodeSignature -LiteralPath $FilePath -Certificate $certificate `
    -HashAlgorithm SHA256 -IncludeChain All -TimestampServer $TimestampUrl
  if ($signature.TimeStamperCertificate -or $attempt -eq 3) { break }
  Write-Warning "Timestamp missing, retrying signing (attempt $attempt of 3)."
  Start-Sleep -Seconds (2 * $attempt)
}
Assert-ReleaseSignature -LiteralPath $FilePath -Thumbprint $certificate.Thumbprint `
  -SelfSigned:$SelfSigned -RequireTimestamp | Out-Null
Write-Output "Signed: $FilePath"
