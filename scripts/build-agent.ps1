$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$AgentDir = Join-Path $Root "agent"
$OutDir = Join-Path $Root "dist"
$OutExe = Join-Path $OutDir "ContestAgent.exe"

$GoExe = $null
if (Get-Command go -ErrorAction SilentlyContinue) {
    $GoExe = (Get-Command go).Source
} elseif (Test-Path "C:\Program Files\Go\bin\go.exe") {
    $GoExe = "C:\Program Files\Go\bin\go.exe"
} else {
    throw "Go compiler not found. Please install Go (https://go.dev/dl/)."
}

if (-not (Test-Path $OutDir)) {
    New-Item -ItemType Directory -Path $OutDir | Out-Null
}

Write-Host "[1/2] Using Go: $GoExe"
& $GoExe version

Write-Host "[2/3] Compiling ContestAgent.exe (windows/amd64, windowless GUI subsystem, stripped)..."
$env:GOOS = "windows"
$env:GOARCH = "amd64"
$env:CGO_ENABLED = "0"

Push-Location $AgentDir
try {
    & $GoExe build -trimpath -ldflags="-s -w -H=windowsgui" -o $OutExe ".\cmd\agent"
    if ($LASTEXITCODE -ne 0) {
        throw "Go build failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

$RceditExe = Join-Path $Root "master-server\node_modules\rcedit\bin\rcedit-x64.exe"
$AgentIcon = Join-Path $Root "assets\icons\agent.ico"
if ((Test-Path $RceditExe) -and (Test-Path $AgentIcon)) {
    Write-Host "[3/3] Embedding agent.ico & version metadata with rcedit..."
    & $RceditExe $OutExe `
        --set-icon $AgentIcon `
        --set-version-string ProductName "LAN Coding Contest Monitor" `
        --set-version-string FileDescription "LAN Coding Contest Agent" `
        --set-file-version "1.0.0.0" `
        --set-product-version "1.0.0.0"
    if ($LASTEXITCODE -ne 0) {
        throw "rcedit failed on ContestAgent.exe with exit code $LASTEXITCODE"
    }
} else {
    Write-Host "[3/3] Skipping icon embedding (rcedit or agent.ico missing)"
}

$SizeMB = [Math]::Round(((Get-Item $OutExe).Length / 1MB), 2)
Write-Host "`n[DONE] Built $OutExe ($SizeMB MB)"
