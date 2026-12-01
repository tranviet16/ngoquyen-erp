# Installs the NgoQuyen AI reading worker on VIETPC. Run once from an elevated PowerShell by the owner, after
# the manual steps in docs/operations/ai-worker.md (worker account, spool folder, claude.exe and portable Node
# installed for the worker account, both checked against the SHA-256 values recorded in the runbook).
#
# What it does:
#   1. verifies the SHA-256 of claude.exe and node.exe against the values you pass;
#   2. copies the worker files to -InstallDir, readable but not writable by the worker account;
#   3. blocks outbound network for the worker's node.exe (only claude.exe may reach the network);
#   4. registers the scheduled task: every minute, "run whether user is logged on or not", no overlap.
#
# It never asks for, stores or prints the Claude token: the worker account stores it itself with
# run-ai-worker.ps1 -SetToken.

#Requires -RunAsAdministrator
param(
  [Parameter(Mandatory)][string]$ClaudeExe,
  [Parameter(Mandatory)][string]$ClaudeSha256,
  [Parameter(Mandatory)][string]$NodeExe,
  [Parameter(Mandatory)][string]$NodeSha256,
  [string]$WorkerUser = "nq-ai-worker",
  [string]$InstallDir = "C:\nq-ai-worker",
  [string]$TaskName = "NgoQuyen AI Worker"
)

$ErrorActionPreference = "Stop"

function Assert-Hash([string]$Path, [string]$Expected) {
  $actual = (Get-FileHash -Algorithm SHA256 -Path $Path).Hash
  if ($actual -ne $Expected.ToUpperInvariant()) { throw "SHA-256 mismatch for ${Path}: got $actual" }
  Write-Host "OK  $Path"
}

Assert-Hash $ClaudeExe $ClaudeSha256
Assert-Hash $NodeExe $NodeSha256

$account = "$env:COMPUTERNAME\$WorkerUser"
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
# Every module ai-worker.mjs loads (test/unit/ai-worker-core.test.ts checks this list against its imports).
$workerFiles = @("ai-worker.mjs", "worker-core.mjs", "worker-job.mjs", "worker-spool.mjs", "cli-signals.json", "run-ai-worker.ps1")
foreach ($file in $workerFiles) {
  Copy-Item -Force (Join-Path $PSScriptRoot $file) (Join-Path $InstallDir $file)
}
$configPath = Join-Path $InstallDir "worker-config.json"
if (-not (Test-Path $configPath)) {
  Copy-Item (Join-Path $PSScriptRoot "worker-config.example.json") $configPath
  Write-Host "Edit $configPath (spoolDir, claudeExe, expectedCliVersion) before the first run."
}
# Administrators keep full control; the worker account may only read and execute its own code and config.
icacls $InstallDir /inheritance:r /grant:r "*S-1-5-32-544:(OI)(CI)F" "SYSTEM:(OI)(CI)F" "${account}:(OI)(CI)RX" | Out-Null

$ruleName = "NgoQuyen AI worker - block node.exe outbound"
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $ruleName -Direction Outbound -Program $NodeExe -Action Block | Out-Null
Write-Host "Firewall: outbound blocked for $NodeExe"

$runner = Join-Path $InstallDir "run-ai-worker.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$runner`" -ConfigPath `"$configPath`" -NodeExe `"$NodeExe`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
  -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$cred = Get-Credential -UserName $account -Message "Windows password of the worker account (Task Scheduler stores it)"
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -User $cred.UserName -Password $cred.GetNetworkCredential().Password -RunLevel Limited -Force | Out-Null
Write-Host "Scheduled task '$TaskName' registered for $account (every minute, no overlap)."
Write-Host "Next: as $account run run-ai-worker.ps1 -SetToken, then the probe (docs/operations/ai-worker.md)."
