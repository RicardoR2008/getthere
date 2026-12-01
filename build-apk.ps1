# Builds the GetThere Android app and copies the installable APK next to this script.
# Run it from PowerShell:
#   powershell -ExecutionPolicy Bypass -File .\build-apk.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

# Gradle needs a Java 17+ JDK: JAVA_HOME if set, else the newest one in ~/.jdks.
if (-not $env:JAVA_HOME) {
    $jdk = Get-ChildItem "$env:USERPROFILE\.jdks" -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1
    if (-not $jdk) { throw "No JDK found. Install Java 21 (for example Eclipse Temurin) and set JAVA_HOME." }
    $env:JAVA_HOME = $jdk.FullName
}

Push-Location (Join-Path $here "android")
try {
    & .\gradlew.bat assembleRelease --console=plain
    if ($LASTEXITCODE -ne 0) { throw "Gradle build failed (exit code $LASTEXITCODE)." }
} finally {
    Pop-Location
}

$apk = Join-Path $here "android\app\build\outputs\apk\release\app-release.apk"
$out = Join-Path $here "GetThere.apk"
Copy-Item $apk $out -Force
Write-Host "Built $out"
