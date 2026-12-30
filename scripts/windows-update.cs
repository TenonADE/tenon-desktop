// 由用户点击更新后才执行，程序放在独立的 daemon 运行目录里。换包时即使断电，
// 下次登录也能在 Tenon.exe 不存在的情况下找回原目录，不创建常驻服务。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

internal static class WindowsUpdate {
    const string Guid = "3c58bdb6-2db8-5382-aa57-fb7410a07167";
    const string Install = @"HKEY_CURRENT_USER\Software\" + Guid;
    const string Uninstall = @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Guid;
    const string RunOnce = @"Software\Microsoft\Windows\CurrentVersion\RunOnce";
    const string Recovery = "TenonUpdateRecovery";
    static string stage, app, exe, old, runtime;

    static string InStage(string file) { return Path.Combine(stage, file); }
    static bool Same(string a, string b) { return String.Equals(a, b, StringComparison.OrdinalIgnoreCase); }
    static bool Ready() {
        return File.Exists(InStage("ready")) && File.ReadAllText(InStage("ready")) == runtime;
    }
    static bool WaitFor(string name) {
        for (int i = 0; i < 300 && Directory.Exists(stage); i++) {
            if (File.Exists(InStage(name))) return true;
            Thread.Sleep(100);
        }
        return false;
    }
    // Electron 的辅助进程和系统扫描有时会短暂占用文件。
    static void Move(string from, string to) {
        for (int i = 0; ; i++) {
            try { Directory.Move(from, to); return; }
            catch (IOException) { if (i >= 60) throw; }
            catch (UnauthorizedAccessException) { if (i >= 60) throw; }
            Thread.Sleep(200);
        }
    }
    static void Restore(string[] record) {
        if (Directory.Exists(old)) {
            if (!File.Exists(Path.Combine(old, "Tenon.exe")) || (File.GetAttributes(old) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Invalid backup");
            if (Directory.Exists(app)) Move(app, InStage("failed"));
            Move(old, app);
            Registry.SetValue(Uninstall, "DisplayName", record[1]);
            Registry.SetValue(Uninstall, "DisplayVersion", record[2]);
        }
        Process.Start(new ProcessStartInfo(exe, "--tenon-rollback") { WorkingDirectory = app, UseShellExecute = false });
    }
    static void InstallNew(string installer) {
        using (var setup = Process.Start(new ProcessStartInfo(installer, "/S --updated") { UseShellExecute = false })) {
            if (!setup.WaitForExit(180000)) { setup.Kill(); setup.WaitForExit(); throw new TimeoutException(); }
            if (setup.ExitCode != 0) throw new IOException("Installation failed");
        }
        var json = File.ReadAllText(Path.Combine(app, @"resources\daemon\package.json"));
        var pkg = new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(json);
        if (pkg["version"] != runtime) throw new IOException("Version mismatch");
        var start = new ProcessStartInfo(exe) { WorkingDirectory = app, UseShellExecute = false };
        start.EnvironmentVariables["TENON_UPDATE_DIR"] = stage;
        using (var next = Process.Start(start)) {
            for (int i = 0; i < 600 && !next.HasExited; i++) {
                if (Ready()) return;
                Thread.Sleep(100);
            }
            if (!next.HasExited) { next.Kill(); next.WaitForExit(); }
            throw new IOException("New window not ready");
        }
    }
    static int Update(string[] args) {
        bool recover = args[0] == "--recover";
        stage = Path.GetFullPath(args[1]);
        app = (string)Registry.GetValue(Install, "InstallLocation", null);
        if (String.IsNullOrEmpty(app) || !Regex.IsMatch(Path.GetFileName(stage), @"^\.tenon-win-[a-zA-Z0-9]{6}$")
            || !Same(Path.GetDirectoryName(app), Path.GetDirectoryName(stage)) || Same(app, stage)
            || (File.GetAttributes(stage) & FileAttributes.ReparsePoint) != 0) return 2;
        exe = Path.Combine(app, "Tenon.exe");
        old = InStage("previous");
        var state = InStage("transaction");
        var command = "\"" + typeof(WindowsUpdate).Assembly.Location + "\" --recover \"" + stage + "\"";
        using (var once = Registry.CurrentUser.CreateSubKey(RunOnce)) {
            if (recover) {
                // 登录后只还原没有确认成功的事务，绝不重新运行下载的安装程序。
                var record = File.ReadAllLines(state);
                if (record.Length != 4 || !Same(record[0], app) || !File.Exists(InStage("go"))) return 3;
                runtime = record[3];
                if (!Ready() && Directory.Exists(old)) Restore(record);
            } else {
                if (once.GetValue(Recovery) != null || command.Length > 260 ||
                    (File.GetAttributes(app) & FileAttributes.ReparsePoint) != 0 ||
                    !File.Exists(Path.Combine(app, "Uninstall Tenon.exe"))) return 4;
                runtime = args[2];
                var installer = InStage("installer.exe");
                var record = new[] { app, (string)Registry.GetValue(Uninstall, "DisplayName", "Tenon"),
                    (string)Registry.GetValue(Uninstall, "DisplayVersion", ""), runtime };
                using (var parent = Process.GetProcessById(Int32.Parse(args[0]))) {
                    if (!Same(parent.MainModule.FileName, exe)) return 5;
                    using (var sha = SHA256.Create())
                    using (var file = File.OpenRead(installer)) {
                        if (!Same(BitConverter.ToString(sha.ComputeHash(file)).Replace("-", ""), args[3])) return 6;
                    }
                    File.WriteAllLines(state, record);
                    File.WriteAllText(InStage("armed"), "");
                    if (!WaitFor("go") || !parent.WaitForExit(30000)) return 7;
                }
                try {
                    once.SetValue(Recovery, command);
                    once.Flush();
                    Move(app, old);
                    InstallNew(installer);
                } catch { Restore(record); }
            }
            // 只有成功或还原完成后才能清理，失败时保留备份和恢复入口。
            if (Same((string)once.GetValue(Recovery), command)) once.DeleteValue(Recovery, false);
        }
        Directory.Delete(stage, true);
        return 0;
    }
    static int Main(string[] args) {
        try { return Update(args); }
        catch (Exception e) { Console.Error.WriteLine(e.GetType().Name); return 1; }
    }
}
