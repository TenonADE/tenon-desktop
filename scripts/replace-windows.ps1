# 由当前用户的 PowerShell 在安装目录外执行，只处理已登记的本用户安装。
$ErrorActionPreference = 'Stop'
$stage = $env:TENON_UPDATE_DIR
$app = $env:TENON_UPDATE_APP
$runtime = $env:TENON_UPDATE_RUNTIME
$installer = Join-Path $stage 'installer.exe'
$old = Join-Path $stage 'previous'
$exe = Join-Path $app 'Tenon.exe'
$key = '3c58bdb6-2db8-5382-aa57-fb7410a07167'
$install = 'HKCU:\Software\' + $key
$uninstall = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\' + $key
$dir = Get-Item -LiteralPath $stage
$parent = Get-Process -Id ([int]$env:TENON_UPDATE_PID)
if ($dir.Name -cnotmatch '^\.tenon-win-[a-zA-Z0-9]{6}$' -or $dir.Parent.FullName -ne (Split-Path -Parent $app) -or
    ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
    ((Get-Item -LiteralPath $app).Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 2 }
if ($parent.Path -ne $exe) { exit 3 }
if ((Get-ItemProperty -LiteralPath $install).InstallLocation -ne $app) { exit 4 }
if (!(Test-Path -LiteralPath (Join-Path $app 'Uninstall Tenon.exe'))) { exit 5 }
if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne $env:TENON_UPDATE_SHA) { exit 6 }
$previous = Get-ItemProperty $uninstall
# 没有收到主进程的交接信号，即使它意外退出也不替换。
[IO.File]::WriteAllText((Join-Path $stage 'armed'), '')
for ($i = 0; $i -lt 300; $i++) {
  if (Test-Path -LiteralPath (Join-Path $stage 'go')) { break }
  if (!(Test-Path -LiteralPath $stage)) { exit 1 }
  Start-Sleep -Milliseconds 100
}
if ($i -eq 300 -or !$parent.WaitForExit(30000)) { exit 1 }
Remove-Item Env:TENON_UPDATE_APP,Env:TENON_UPDATE_PID,Env:TENON_UPDATE_RUNTIME,Env:TENON_UPDATE_SHA,Env:TENON_UPDATE_DIR

function Move-TenonDirectory($from, $to) {
  # Electron 的辅助进程和防病毒扫描可能暂时占用文件。
  for ($i = 0; ; $i++) {
    try { [IO.Directory]::Move($from, $to); return }
    catch { if ($i -ge 60) { throw }; Start-Sleep -Milliseconds 200 }
  }
}
$updated = $false
try {
  Move-TenonDirectory $app $old
  $setup = Start-Process -FilePath $installer -ArgumentList '/S --updated' -PassThru
  if (!$setup.WaitForExit(180000)) { $setup.Kill(); $setup.WaitForExit(); throw 'Install timeout' }
  if ($setup.ExitCode -ne 0) { throw 'Install failed' }
  $pkg = Get-Content -LiteralPath (Join-Path $app 'resources\daemon\package.json') -Raw | ConvertFrom-Json
  if ($pkg.version -cne $runtime) { throw 'Version mismatch' }
  $env:TENON_UPDATE_DIR = $stage
  $next = Start-Process -FilePath $exe -WorkingDirectory $app -PassThru
  $ready = Join-Path $stage 'ready'
  for ($i = 0; $i -lt 600 -and !$next.HasExited; $i++) {
    if ((Test-Path -LiteralPath $ready) -and [IO.File]::ReadAllText($ready) -ceq $runtime) { $updated = $true; break }
    Start-Sleep -Milliseconds 100
  }
  if (!$updated) {
    if (!$next.HasExited) { $next.Kill(); $next.WaitForExit() }
    throw 'New window not ready'
  }
} catch {
  # 还原失败时保留 previous，不能在 finally 中无条件删除。
  $env:TENON_UPDATE_DIR = $null
  if (Test-Path -LiteralPath $old) {
    if (Test-Path -LiteralPath $app) { Move-TenonDirectory $app (Join-Path $stage 'failed') }
    Move-TenonDirectory $old $app
    Set-ItemProperty $uninstall DisplayName $previous.DisplayName -ErrorAction SilentlyContinue
    Set-ItemProperty $uninstall DisplayVersion $previous.DisplayVersion -ErrorAction SilentlyContinue
  }
  Start-Process -FilePath $exe -ArgumentList '--tenon-rollback' -WorkingDirectory $app
}
Remove-Item -LiteralPath $stage -Force -Recurse
