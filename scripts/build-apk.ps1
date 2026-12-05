# Release APK -> dist/karman-<version>.apk
# Android Gradle Plugin refuses non-ASCII project paths on Windows,
# so the build runs from a temporary drive letter when the path has any.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$version = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version

$work = $root; $drive = $null
if ($root -match '[^\x00-\x7F]') {
  $drive = 'KLMNOPQRSTUVWXYZ'.ToCharArray() | ForEach-Object { "${_}:" } |
    Where-Object { -not (Test-Path "$_\") } | Select-Object -First 1
  subst $drive (Split-Path $root -Parent)
  $work = Join-Path "$drive\" (Split-Path $root -Leaf)
}
try {
  Push-Location "$work\android"
  .\gradlew.bat assembleRelease --console=plain
  if ($LASTEXITCODE) { throw "gradle failed: $LASTEXITCODE" }
} finally {
  Pop-Location
  if ($drive) { subst $drive /d }
}

$out = "$root\android\app\build\outputs\apk\release"
$apk = Get-ChildItem $out -Filter *.apk | Where-Object Name -notmatch 'unsigned' | Select-Object -First 1
if (-not $apk) { throw "no signed APK in $out (is ../offline-budget-signing/keystore.properties there?)" }
New-Item -ItemType Directory -Force "$root\dist" | Out-Null
Copy-Item $apk.FullName "$root\dist\karman-$version.apk" -Force
"dist\karman-$version.apk  $([math]::Round($apk.Length / 1MB, 2)) MB"
