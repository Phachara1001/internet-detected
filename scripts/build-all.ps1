$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$OutDir = Join-Path $Root "dist"

Write-Host "==============================================="
Write-Host " Building LAN Coding Contest Monitor (.exe)"
Write-Host "==============================================="

Push-Location $Root
try {
    Write-Host "`n--- Building ContestMaster.exe ---"
    & node (Join-Path $PSScriptRoot "build-master.js")
    if ($LASTEXITCODE -ne 0) {
        throw "ContestMaster.exe build failed"
    }

    Write-Host "`n--- Building ContestAgent.exe ---"
    & powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build-agent.ps1")
    if ($LASTEXITCODE -ne 0) {
        throw "ContestAgent.exe build failed"
    }

    Write-Host "`n--- Copying deployment scripts to dist/ ---"
    Copy-Item (Join-Path $PSScriptRoot "install-agent-service.ps1") $OutDir -Force
    Copy-Item (Join-Path $PSScriptRoot "uninstall-agent-service.ps1") $OutDir -Force
    Copy-Item (Join-Path $PSScriptRoot "agent-config.example.json") $OutDir -Force
    Copy-Item (Join-Path $PSScriptRoot "DEPLOY-README.txt") $OutDir -Force

    Write-Host "`n==============================================="
    Write-Host " Build Artifacts in $OutDir"
    Write-Host "==============================================="
    Get-ChildItem $OutDir | Select-Object Name, @{Name="Size(MB)";Expression={[Math]::Round($_.Length / 1MB, 2)}}, LastWriteTime | Format-Table -AutoSize
} finally {
    Pop-Location
}
