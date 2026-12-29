// Register a private default verb for file-system directories only. In particular,
// do not replace Folder\open (also used for virtual locations) or Explorer itself.
using Microsoft.Win32;
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class DefaultFolder
{
    const string Shell = @"Software\Classes\Directory\shell";
    const string Verb = "Tabula.OpenFolder";
    const string Previous = "PreviousVerb";

    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);

    static bool Same(string a, string b) { return String.Equals(a, b, StringComparison.OrdinalIgnoreCase); }

    static string Read(RegistryKey key, string name)
    {
        if (key == null) return null;
        var value = key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames);
        if (value == null) return null;
        if (key.GetValueKind(name) != RegistryValueKind.String)
            throw new InvalidOperationException("文件夹关联的类型不受支持，未修改原设置。");
        return (string)value;
    }

    // The test harness passes an isolated, disposable root instead of HKCU.
    internal static bool Run(RegistryKey user, string action, string executable)
    {
        if (action != "status" && action != "enable" && action != "restore")
            throw new ArgumentException("无效的文件夹关联操作。");
        string command = "\"" + executable + "\" --tabula-open \"%1\\.\"";
        using (var shell = action == "enable" ? user.CreateSubKey(Shell) : user.OpenSubKey(Shell, action == "restore"))
        using (var verb = shell == null ? null : shell.OpenSubKey(Verb))
        using (var cmd = verb == null ? null : verb.OpenSubKey("command"))
        {
            string current = Read(shell, "");
            bool selected = Same(current, Verb);
            if ((verb != null && !Same(Read(cmd, ""), command)) || (selected && verb == null))
                throw new InvalidOperationException("Tabula 的文件夹关联已损坏或属于另一份安装，请检查安装位置。");
            if (action == "status") return selected;
            if (action == "restore")
            {
                if (verb == null) return false;
                // A later choice by the user or another program takes precedence.
                if (selected)
                {
                    string previous = Read(verb, Previous);
                    if (previous == null) shell.DeleteValue("", false);
                    else shell.SetValue("", previous);
                }
                shell.DeleteSubKeyTree(Verb);
                return false;
            }
            if (selected) return true; // Never back up our own verb on a repeated request.
            // Leave room for the NSIS uninstaller to read both values without truncation.
            if (command.Length >= 1024 || (current != null && current.Length >= 1024))
                throw new InvalidOperationException("安装路径或原有文件夹关联过长，无法安全备份。");
            try
            {
                using (var item = shell.CreateSubKey(Verb))
                {
                    // An absent value inherits the machine setting. An empty string is distinct.
                    if (current == null) item.DeleteValue(Previous, false);
                    else item.SetValue(Previous, current);
                    item.SetValue("", "打开 (Tabula)");
                    item.SetValue("Icon", "\"" + executable + "\",0");
                    using (var open = item.CreateSubKey("command")) open.SetValue("", command);
                }
                // Publish only after the command and backup are both complete.
                if (Read(shell, "") != current) throw new IOException("文件夹打开方式已更改，请重试。");
                shell.SetValue("", Verb);
            }
            catch
            {
                if (verb == null && !Same(Read(shell, ""), Verb)) shell.DeleteSubKeyTree(Verb, false);
                throw;
            }
            return true;
        }
    }

    public static int Main(string[] args)
    {
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        Console.SetError(new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false)) { AutoFlush = true });
        try
        {
            if (args.Length != 2 || !Same(Path.GetFileName(args[1]), "Tabula.exe") || !File.Exists(args[1]))
                throw new ArgumentException("找不到已安装的 Tabula。");
            string exe = Path.GetFullPath(args[1]);
            bool enabled = Run(Registry.CurrentUser, args[0], exe);
            if (args[0] != "status")
            {
                SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); // SHCNE_ASSOCCHANGED
                if (Run(Registry.CurrentUser, "status", exe) != enabled)
                    throw new IOException("未能确认文件夹打开方式，请重新检查设置。");
            }
            Console.WriteLine(enabled ? "enabled" : "disabled");
            return 0;
        }
        catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}
