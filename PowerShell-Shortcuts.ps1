# Expense Capture ERP — PowerShell shortcuts
$ERP_ROOT = "C:\Users\Morne\Documents\AI Projects\expense-capture-erp"
$env:JAVA_HOME = "C:\Program Files\Microsoft\jdk-21.0.13.103-hotspot"

function EA {
    Push-Location $ERP_ROOT
    Write-Host "[EA] Pulling repo with rebase..." -ForegroundColor Cyan
    git pull --rebase
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[EA] Pull failed. Fix conflicts, then run: git rebase --continue" -ForegroundColor Red
        Pop-Location
        return
    }
    Write-Host "[EA] Pull complete." -ForegroundColor Green
    Pop-Location
}

function EB {
    Push-Location $ERP_ROOT
    Write-Host "[EB] Building Android APK..." -ForegroundColor Cyan
    npm run android:build
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[EB] APK build complete." -ForegroundColor Green
    } else {
        Write-Host "[EB] APK build failed." -ForegroundColor Red
    }
    Pop-Location
}

function EC {
    Push-Location $ERP_ROOT
    Write-Host "[EC] Building Windows EXE (NSIS)..." -ForegroundColor Cyan
    npm run desktop:dist
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[EC] EXE build complete. Check release/ folder." -ForegroundColor Green
    } else {
        Write-Host "[EC] EXE build failed." -ForegroundColor Red
    }
    Pop-Location
}

function EAA {
    param([string]$Message = "chore: auto-sync via EAA")
    Push-Location $ERP_ROOT
    Write-Host "[EAA] Committing all changes and pulling..." -ForegroundColor Cyan
    npm run git:auto -- $Message
    Pop-Location
}

Write-Host "ERP shortcuts loaded: EA (pull)  EB (build APK)  EC (build EXE)  EAA (auto-commit+pull)" -ForegroundColor DarkGray
