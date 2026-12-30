# 仅手动验证时在一次性 runner 导入空白 Ubuntu，不随应用打包。
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'Use a disposable GitHub-hosted runner'
}
$env:WSL_UTF8 = '1'
Set-Location $env:RUNNER_TEMP
function Get-TestFile($url, $pattern) {
  $list = (Invoke-WebRequest "$url/SHA256SUMS").Content
  if ($list -is [byte[]]) { $list = [Text.Encoding]::UTF8.GetString($list) }
  $line = ($list -split "\n" | Where-Object { $_ -match $pattern } | Select-Object -First 1)
  if (!$line) { throw 'Missing test file checksum' }
  $sha, $name = $line.Trim() -split '\s+\*?'
  if ($name -notmatch '^[A-Za-z0-9.-]+$') { throw 'Invalid filename' }
  Invoke-WebRequest "$url/$name" -OutFile $name
  if ((Get-FileHash $name -Algorithm SHA256).Hash -ne $sha) { throw 'Test file checksum mismatch' }
  return (Resolve-Path $name).Path
}
$image = Get-TestFile 'https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release' 'ubuntu-base-24\.04(\.\d+)?-base-amd64\.tar\.gz$'
$v = node -p process.version
$url = "https://nodejs.org/dist/$v"
$file = "node-$v-linux-x64.tar.gz"
$sums = (Invoke-WebRequest "$url/SHASUMS256.txt").Content
if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }
Invoke-WebRequest "$url/$file" -OutFile $file
$hash = (Get-FileHash $file -Algorithm SHA256).Hash.ToLowerInvariant()
if (!$sums.Contains("$hash  $file")) { throw 'Node checksum mismatch' }
foreach ($distro in 'TenonTest', 'TenonCopy') {
  wsl.exe --import $distro "$env:RUNNER_TEMP\$distro" $image --version 2
  if ($LASTEXITCODE) { throw 'This runner could not create a WSL2 VM' }
  wsl.exe -d $distro -u root --exec /usr/sbin/useradd -m -s /bin/bash tester
  if ($LASTEXITCODE) { throw 'WSL2 initialization failed' }
  wsl.exe --manage $distro --set-default-user tester
  if ($LASTEXITCODE) { throw 'Could not select the WSL test user' }
  # 先放在默认 PATH 之外。桌面冒烟会在测试用户的登录 shell 里启用它。
  wsl.exe -d $distro -u root --exec tar -xzf $file --strip-components=1 -C /opt "node-$v-linux-x64/bin/node"
  if ($LASTEXITCODE) { throw 'Could not prepare Linux Node' }
  wsl.exe -d $distro --exec /opt/bin/node -v
  if ($LASTEXITCODE) { throw 'No Linux Node' }
}
'TENON_WSL_TEST=TenonTest' >> $env:GITHUB_ENV
