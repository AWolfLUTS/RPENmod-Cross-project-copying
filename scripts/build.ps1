#!/usr/bin/env pwsh
# Thin wrapper: version resolution, manifest/README sync and packaging all live
# in build.py, so there is exactly one source of truth (the root VERSION file).
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root
try {
  python scripts/build.py
} finally {
  Pop-Location
}
