param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+(-(?:alpha|beta)\.[1-9]\d*)?$')][string]$Version)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
if ($env:OS -ne 'Windows_NT' -or (node -p process.arch) -ne 'x64') { throw 'Windows x64 required' }
if ($env:GITHUB_ACTIONS -and !(Test-Path dist/tenon-wsl-x64.tgz)) { throw 'Missing Linux runtime for WSL2' }
pnpm build
if ($LASTEXITCODE) { throw 'Desktop build failed' }
node scripts/pack-daemon.mjs $Version
if ($LASTEXITCODE) { throw 'Daemon packaging failed' }
node --input-type=module -e "import { scanRelease } from './scripts/scan-release.mjs'; scanRelease('dist/daemon/package.json')"
if ($LASTEXITCODE) { throw 'Package scan failed' }
pnpm exec electron-builder --win nsis --x64 --publish never --config electron-builder.yml "-c.extraMetadata.version=$Version"
if ($LASTEXITCODE) { throw 'NSIS build failed' }
$installer = "Tenon-$Version-windows-x64.exe"
$hash = (Get-FileHash "dist/$installer" -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $installer" | Set-Content "dist/$installer.sha256" -Encoding ascii
if ($env:GITHUB_ACTIONS) {
  @{
    version = $Version
    commits = Get-Content ../sources.json -Raw | ConvertFrom-Json
    runtime = (Get-Content dist/daemon/package.json -Raw | ConvertFrom-Json).version
    size = (Get-Item "dist/$installer").Length
    sha256 = $hash
  } | ConvertTo-Json -Depth 3 | Set-Content dist/windows.json -Encoding utf8NoBOM
}
Write-Host "SHA256 $hash"
