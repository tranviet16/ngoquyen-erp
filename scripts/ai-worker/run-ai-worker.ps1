# Starts one run of the NgoQuyen AI reading worker (Task Scheduler calls it every minute, under the dedicated
# worker account, with "Do not start a new instance"). See docs/operations/ai-worker.md.
#
#   run-ai-worker.ps1 -SetToken     store the token printed by `claude setup-token`, read from the clipboard
#                                   (never from the command line or a prompt), encrypted with DPAPI for this account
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
  # The token is read from the clipboard, not typed or pasted at a prompt. It is longer than one console line, so
  # a console copy carries a line break at each wrap: Read-Host stopped at the first one, stored a cut token (401 on
  # every call) and left the rest of the paste at the next prompt, where it could land in the command history.
  $text = Get-Clipboard -Raw
  try {
    # Drop every whitespace character to rejoin the wrapped pieces.
    $token = "$text" -replace '\s', ''
    # The clipboard must hold the token and nothing else. With the whitespace gone, words copied after the token
    # would be glued onto it, so picking the token out of a longer copy could store a wrong one.
    if ($token -cnotmatch '^sk-ant-oat01-[A-Za-z0-9_\-]+$') {
      throw "The clipboard does not hold just a token from 'claude setup-token'. Select only the token, copy it, and run -SetToken again. Nothing stored."
    }
    if ($token.Length -lt 80 -or $token.Length -gt 160) {
      throw "The copied token has $($token.Length) characters, expected 80 to 160. Copy the whole token, and only the token, and run -SetToken again. Nothing stored."
    }
    New-Item -ItemType Directory -Force -Path (Split-Path $tokenFile) | Out-Null
    # ConvertFrom-SecureString without -Key uses DPAPI scoped to the current user.
    ConvertTo-SecureString -String $token -AsPlainText -Force | ConvertFrom-SecureString |
      Set-Content -Path $tokenFile -Encoding ascii
    icacls $tokenFile /inheritance:r /grant:r "$($env:USERNAME):(R,W)" | Out-Null
    Write-Host "Token stored for $env:USERNAME (DPAPI, $($token.Length) characters). Remember to rotate it before it expires."
  } finally {
    $text = $null
    $token = $null
    # Leave no copy of the token (or of a rejected attempt) on the clipboard.
    Set-Clipboard -Value ' '
  }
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
