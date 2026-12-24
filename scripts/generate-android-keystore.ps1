# Generates a local Android release keystore using JDK `keytool` (no Play Store required).
# Never commit the generated .jks file or android/key.properties!

param(
    [string]$OutPath = "apps\mobile\keys\gps-release.jks",
    [string]$Alias = "gps_release"
)

$dir = Split-Path -Parent $OutPath
if ($dir -and -not (Test-Path $dir)) {
    New-Item -ItemType Directory -Path $dir | Out-Null
}

keytool -genkeypair `
    -v `
    -keystore $OutPath `
    -keyalg RSA `
    -keysize 2048 `
    -validity 10000 `
    -alias $Alias `
    -dname "CN=Pathik Track, OU=Mobile, O=Client, L=Dhaka, S=Dhaka, C=BD"

Write-Host "Keystore generated at $OutPath. Copy apps\mobile\android\key.properties.example to key.properties and fill passwords."
