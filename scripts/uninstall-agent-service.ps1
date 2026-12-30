param(
    [string]$InstallDir = "C:\Program Files\ContestAgent",
    [switch]$KeepData
)

$ErrorActionPreference = "Stop"

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "[ERROR] กรุณารันสคริปต์นี้ด้วยสิทธิ์ Administrator (Run as Administrator)" -ForegroundColor Red
    exit 1
}

$ServiceName = "ContestAgent"
$TaskName = "ContestAgentInteractive"
$FirewallRuleName = "LAN Coding Contest Agent"

Write-Host "[1/3] Removing Windows Service & Scheduled Task..."
$existingSvc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existingSvc) {
    Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
    sc.exe delete $ServiceName | Out-Null
}
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Get-Process -Name "ContestAgent" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

Write-Host "[2/3] Removing firewall rule..."
Remove-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue

Write-Host "[3/3] Cleaning up files..."
if (Test-Path $InstallDir) {
    Remove-Item -Recurse -Force $InstallDir -ErrorAction SilentlyContinue
}
if (-not $KeepData -and (Test-Path "C:\ProgramData\ContestAgent")) {
    Remove-Item -Recurse -Force "C:\ProgramData\ContestAgent" -ErrorAction SilentlyContinue
}

Write-Host "`n[DONE] ถอนการติดตั้ง ContestAgent เรียบร้อยแล้ว" -ForegroundColor Green
