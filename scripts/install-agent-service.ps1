param(
    [string]$MasterUrl = "",
    [string]$InstallDir = "C:\Program Files\ContestAgent",
    [int]$DiscoveryPort = 3001,
    [ValidateSet("Service", "InteractiveTask")]
    [string]$Mode = "Service"
)

$ErrorActionPreference = "Stop"

# Check Administrator elevation
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host "[ERROR] กรุณารันสคริปต์นี้ด้วยสิทธิ์ Administrator (Run as Administrator)" -ForegroundColor Red
    exit 1
}

$ServiceName = "ContestAgent"
$TaskName = "ContestAgentInteractive"
$FirewallRuleName = "LAN Coding Contest Agent"

# Locate ContestAgent.exe next to this script or in repo dist/
$SourceExe = Join-Path $PSScriptRoot "ContestAgent.exe"
if (-not (Test-Path $SourceExe)) {
    $AltExe = Join-Path (Split-Path -Parent $PSScriptRoot) "dist\ContestAgent.exe"
    if (Test-Path $AltExe) {
        $SourceExe = $AltExe
    } else {
        Write-Host "[ERROR] ไม่พบไฟล์ ContestAgent.exe ใน $PSScriptRoot" -ForegroundColor Red
        exit 1
    }
}

Write-Host "[1/4] Installing ContestAgent to $InstallDir ..."
if (-not (Test-Path $InstallDir)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
}

# Stop existing instances before overwriting exe
$existingSvc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existingSvc) {
    Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
}
Get-Process -Name "ContestAgent" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

$TargetExe = Join-Path $InstallDir "ContestAgent.exe"
$ConfigPath = Join-Path $InstallDir "agent-config.json"
Copy-Item $SourceExe $TargetExe -Force

Write-Host "[2/4] Writing configuration to $ConfigPath ..."
$ConfigObj = @{
    master_url = $MasterUrl
    discovery_port = $DiscoveryPort
    buffer_path = "C:\ProgramData\ContestAgent\offline_buffer.jsonl"
    log_path = "C:\ProgramData\ContestAgent\agent.log"
    heartbeat_interval_ms = 2000
    screenshot_interval_ms = 6000
    network_check_interval_ms = 5000
    git_poll_interval_ms = 1000
    traffic_poll_interval_ms = 4000
    max_screen_width = 1280
    jpeg_quality = 55
    live_jpeg_quality = 45
}
$ConfigObj | ConvertTo-Json -Depth 4 | Set-Content -Path $ConfigPath -Encoding UTF8

Write-Host "[3/4] Configuring Windows Firewall outbound rule..."
Remove-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName $FirewallRuleName `
    -Direction Outbound `
    -Program $TargetExe `
    -Action Allow `
    -Profile Any | Out-Null

if ($Mode -eq "Service") {
    Write-Host "[4/4] Registering Windows Service ($ServiceName) as LocalSystem..."
    if ($existingSvc) {
        sc.exe delete $ServiceName | Out-Null
        Start-Sleep -Seconds 1
    }

    $binPath = "`"$TargetExe`" -config `"$ConfigPath`""
    sc.exe create $ServiceName binPath= $binPath start= auto obj= LocalSystem DisplayName= "LAN Coding Contest Agent" | Out-Null
    sc.exe description $ServiceName "Monitoring agent for LAN Coding Contest transparency and network enforcement." | Out-Null
    sc.exe failure $ServiceName reset= 86400 actions= restart/5000/restart/5000/restart/10000 | Out-Null
    Start-Service -Name $ServiceName

    Write-Host "`n[DONE] ติดตั้งและเริ่ม ContestAgent Service เรียบร้อยแล้ว!" -ForegroundColor Green
    Write-Host "หมายเหตุ: หากต้องการให้จับภาพหน้าจอ (Screenshot) และ Active Window ได้เต็มรูปแบบบน Windows รุ่นใหม่ สามารถใช้พารามิเตอร์ -Mode InteractiveTask แทนได้ครับ" -ForegroundColor Yellow
} else {
    Write-Host "[4/4] Registering Interactive Scheduled Task ($TaskName) at Logon (Highest Privileges)..."
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

    $action = New-ScheduledTaskAction -Execute $TargetExe -Argument "-config `"$ConfigPath`""
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $principalTask = New-ScheduledTaskPrincipal -GroupId "BUILTIN\Users" -RunLevel Highest
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 365)

    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principalTask -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue

    Write-Host "`n[DONE] ติดตั้งและเริ่ม ContestAgent (InteractiveTask) เรียบร้อยแล้ว!" -ForegroundColor Green
}

if ([string]::IsNullOrWhiteSpace($MasterUrl)) {
    Write-Host "โหมดเชื่อมต่อ: LAN Auto-Discovery (UDP Port $DiscoveryPort)"
} else {
    Write-Host "โหมดเชื่อมต่อ: Direct Master URL ($MasterUrl)"
}
