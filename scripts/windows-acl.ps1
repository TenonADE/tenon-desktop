param([string]$Pipe, [string]$TenonHome, [string]$PipeClient)
$ErrorActionPreference = 'Stop'
# The runner uses pwsh. Windows PowerShell must load its own inbox modules.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Only run in a hosted CI job' }
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$stream = [IO.Pipes.NamedPipeClientStream]::new('.', $Pipe, [IO.Pipes.PipeDirection]::InOut)
try {
  $stream.Connect(3000)
  $acl = $stream.GetAccessControl()
  $allow = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object AccessControlType -eq Allow)
  if ($allow.Count -ne 1 -or !$allow[0].IdentityReference.Equals($sid)) { throw 'Unexpected pipe permissions' }
} finally { $stream.Dispose() }
foreach ($name in 'run','data') {
  $acl = [IO.DirectoryInfo]::new((Join-Path $TenonHome $name)).GetAccessControl()
  $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
  if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or !$rules[0].IdentityReference.Equals($sid)) { throw "Unsafe $name ACL" }
}
# Verify from a temporary, unprivileged local logon in the disposable VM.
$name = 'tn' + [guid]::NewGuid().ToString('N').Substring(0,12)
$password = [Net.NetworkCredential]::new('', ('aZ7!' + [guid]::NewGuid().ToString('N'))).SecurePassword
$user = New-LocalUser -Name $name -Password $password
try {
  if (!(Get-LocalGroupMember -SID 'S-1-5-32-545' | Where-Object { $_.SID -eq $user.SID })) {
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $user
  }
  $test = @"
try {
  [IO.Pipes.NamedPipeClientStream]::new('.', '$Pipe', [IO.Pipes.PipeDirection]::InOut).Connect(3000)
  exit 1
} catch [UnauthorizedAccessException] { exit 0 } catch { exit 2 }
"@
  $command = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($test))
  $identity = [PSCredential]::new("$env:COMPUTERNAME\$name", $password)
  $probe = Start-Process "$PSHOME\powershell.exe" -Credential $identity -ArgumentList "-NoProfile -NonInteractive -EncodedCommand $command" -WorkingDirectory "$env:WINDIR" -Wait -PassThru
  if ($probe.ExitCode -ne 0) { throw "Unexpected cross-account result $($probe.ExitCode)" }
  Write-Host "Current user allowed; second local user was denied."

  # Verify the reverse direction on an isolated test pipe owned by the temporary user.
  $fixture = "tenon-ci-" + [guid]::NewGuid().ToString("N")
  $server = @"
`$ErrorActionPreference = 'Stop'
`$stream = [IO.Pipes.NamedPipeServerStream]::new('$fixture', 'InOut')
try {
  `$stream.WaitForConnection()
  try {
    if (`$stream.ReadByte() -ne -1) { exit 3 }
  } catch [IO.IOException] {
    # The client closed without writing. Windows reports EOF or ERROR_BROKEN_PIPE.
    if ((`$_.Exception.HResult -band 65535) -notin 109,232,233) { exit 4 }
  }
} finally { `$stream.Dispose() }
exit 0
"@
  $command = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($server))
  $hostProcess = Start-Process "$PSHOME\powershell.exe" -Credential $identity -ArgumentList "-NoProfile -NonInteractive -EncodedCommand $command" -WorkingDirectory "$env:WINDIR" -PassThru
  try {
    # Hold the process handle until its exit code has been collected.
    $null = $hostProcess.Handle
    @'
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const { connectWindowsPipe } = await import(pathToFileURL(process.argv[2]).href);
for (let i = 0; i < 80; i++) {
  try {
    const socket = await connectWindowsPipe("\\\\.\\pipe\\" + process.argv[3]);
    socket.destroy();
    throw new Error("Accepted a server owned by a different user");
  } catch (error) {
    if (error.message === "Untrusted local daemon") {
      console.log("The installed client rejected the test server.");
      break;
    }
    if (error.code !== "ENOENT" || i === 79) throw error;
    await delay(100);
  }
}
'@ | node --input-type=module - $PipeClient $fixture
    if ($LASTEXITCODE -ne 0) { throw "Unexpected pipe client result: $LASTEXITCODE" }
    if (!$hostProcess.WaitForExit(5000)) { throw "Pipe server did not finish" }
    if ($hostProcess.ExitCode -ne 0) { throw "Pipe server status: $($hostProcess.ExitCode)" }
    Write-Host "Rejected a different pipe owner before sending any data."
  } finally {
    if (!$hostProcess.HasExited) { $hostProcess.Kill() }
  }
} finally { Remove-LocalUser -Name $name }
