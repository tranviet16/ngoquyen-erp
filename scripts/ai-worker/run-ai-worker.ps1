# Starts one run of the NgoQuyen AI reading worker (Task Scheduler calls it every minute, under the dedicated
# worker account, with "Do not start a new instance"). See docs/operations/ai-worker.md.
#
#   run-ai-worker.ps1 -SetToken     store the token printed by `claude setup-token` (asked as a SecureString,
#                                   never taken from the command line), encrypted with DPAPI for this account
#   run-ai-worker.ps1 -ClearToken   delete the stored token (revocation; also revoke it at claude.ai)
#   run-ai-worker.ps1               decrypt the token into this process only and run ai-worker.mjs once
#
# Run it as the worker account (nq-ai-worker). The token can only be decrypted by that account on this machine.

param(
  [switch]$SetToken,
  [switch]$ClearToken,
  [string]$ConfigPath = (Join-Path $PSScriptRoot "worker-config.json"),
  [string]$NodeExe = (Join-Path $env:LOCALAPPDATA "nq-ai\node\node.exe")
)

$ErrorActionPreference = "Stop"
$tokenFile = Join-Path $env:LOCALAPPDATA "nq-ai\token.dpapi"

if ($SetToken) {
  $secure = Read-Host -AsSecureString "Paste the token printed by 'claude setup-token'"
  if ($secure.Length -lt 20) { throw "Token looks too short; nothing stored." }
  New-Item -ItemType Directory -Force -Path (Split-Path $tokenFile) | Out-Null
  # ConvertFrom-SecureString without -Key uses DPAPI scoped to the current user.
  $secure | ConvertFrom-SecureString | Set-Content -Path $tokenFile -Encoding ascii
  icacls $tokenFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
  Write-Host "Token stored for $env:USERNAME (DPAPI). Remember to rotate it before it expires."
  return
}

if ($ClearToken) {
  if (Test-Path $tokenFile) { Remove-Item -Force $tokenFile }
  Write-Host "Stored token deleted. Revoke it at claude.ai as well."
  return
}

if (-not (Test-Path $tokenFile)) { throw "No stored token: run run-ai-worker.ps1 -SetToken as the worker account." }
if (-not (Test-Path $NodeExe)) { throw "Node not found at $NodeExe" }
if (-not (Test-Path $ConfigPath)) { throw "Worker config not found at $ConfigPath" }

$secure = Get-Content -Path $tokenFile | ConvertTo-SecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

# API keys outrank the OAuth token in Claude Code: never let one reach the worker. The worker also builds the
# child environment from an allowlist, so this is a second guard.
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
$env:CLAUDE_CODE_OAUTH_TOKEN = $token
$token = $null

try {
  & $NodeExe (Join-Path $PSScriptRoot "ai-worker.mjs") $ConfigPath
  $code = $LASTEXITCODE
} finally {
  Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ErrorAction SilentlyContinue
}
exit $code
