using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

// No HKCU writes or shell notifications. The real handler operates on a private
// application hive, and Windows resolves its default verb through a key handle.
static class FolderDefaultTest
{
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]
    static extern int RegLoadAppKey(string file, out SafeRegistryHandle handle, int access, int options, int reserved);
    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
    static extern int AssocQueryStringByKey(int flags, int query, SafeRegistryHandle key,
        string extra, StringBuilder output, ref int length);

    static void Check(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }

    static void Test(RegistryKey root)
    {
        const string exe = @"C:\我的 应用\Tabula.exe";
        const string shellKey = @"Software\Classes\Directory\shell";
        const string verb = "Tabula.OpenFolder";
        Check(!DefaultFolder.Run(root, "status", exe) && root.SubKeyCount == 0, "status must be read-only");
        using (var shell = root.CreateSubKey(shellKey))
        using (var menu = shell.CreateSubKey(@"Tabula\command"))
        {
            menu.SetValue("", "original menu");
            foreach (string original in new[] { null, "", "none", "另一款应用" })
            {
                if (original == null) shell.DeleteValue("", false);
                else shell.SetValue("", original);
                Check(DefaultFolder.Run(root, "enable", exe), "enable");
                Check(DefaultFolder.Run(root, "enable", exe), "repeat enable");
                Check(DefaultFolder.Run(root, "status", exe), "enabled status");
                Check((string)shell.GetValue("") == verb, "default verb");
                using (var dir = root.OpenSubKey(@"Software\Classes\Directory"))
                {
                    int size = 1024;
                    var result = new StringBuilder(size);
                    int hr = AssocQueryStringByKey(0, 1, dir.Handle, null, result, ref size);
                    Check(hr == 0 && result.ToString() == "\"" + exe + "\" --tabula-open \"%1\\.\"",
                        "Windows default command: " + hr + " " + result);
                }
                Check(!DefaultFolder.Run(root, "restore", exe), "restore");
                Check((string)shell.GetValue("") == original, "restore exact original");
                Check(shell.OpenSubKey(verb) == null, "remove only the private verb");
            }
            DefaultFolder.Run(root, "enable", exe);
            shell.SetValue("", "ChangedLater");
            Check(!DefaultFolder.Run(root, "status", exe), "detect external change");
            DefaultFolder.Run(root, "restore", exe);
            Check((string)shell.GetValue("") == "ChangedLater", "preserve later choice");
            Check((string)menu.GetValue("") == "original menu", "preserve context menu");
            using (var foreign = shell.CreateSubKey(verb + @"\command"))
            {
                foreign.SetValue("", "another installation");
                foreach (string action in new[] { "enable", "restore" })
                {
                    try { DefaultFolder.Run(root, action, exe); throw new Exception("expected ownership conflict"); }
                    catch (InvalidOperationException) { }
                    Check((string)foreign.GetValue("") == "another installation", "preserve other installation");
                }
            }
        }
    }

    public static int Main(string[] args)
    {
        try
        {
            SafeRegistryHandle handle;
            int error = RegLoadAppKey(args[0], out handle, 0x2001f, 1, 0);
            if (error != 0) throw new Win32Exception(error);
            using (handle)
            using (var root = RegistryKey.FromHandle(handle)) Test(root);
            Console.WriteLine("OK");
            return 0;
        }
        catch (Exception error) { Console.Error.WriteLine(error); return 1; }
    }
}
