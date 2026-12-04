$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$arduinoJsonInc = Join-Path $env:USERPROFILE "Documents\Arduino\libraries\ArduinoJson\src"
$outExe = Join-Path $PSScriptRoot "test_firmware_core.exe"

if (-not (Test-Path $arduinoJsonInc)) {
    throw "ArduinoJson library not found at $arduinoJsonInc. Install ArduinoJson via Arduino IDE or arduino-cli."
}

Write-Host "Compiling host C++17 firmware test suite..."
g++ -std=c++17 -Wall -Wextra -Werror `
    -I"$arduinoJsonInc" `
    -I"$repoRoot\firmware\aqualoop_esp32" `
    "$repoRoot\firmware\aqualoop_esp32\safety_core.cpp" `
    "$repoRoot\firmware\aqualoop_esp32\protocol_json.cpp" `
    "$PSScriptRoot\test_firmware_core.cpp" `
    -o "$outExe"
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

Write-Host "Running host C++17 firmware tests..."
& "$outExe"
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
