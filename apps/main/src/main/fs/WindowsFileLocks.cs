// Read-only Restart Manager query for one failed file operation.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class TabulaFileLocks
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct ProcessInfo
    {
        public uint Pid;
        public System.Runtime.InteropServices.ComTypes.FILETIME Start;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
        public uint Type, Status, Session, Restartable;
    }

    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmStartSession(out uint handle, uint flags, StringBuilder key);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
    static extern int RmRegisterResources(uint handle, uint count, string[] files,
        uint applications, IntPtr processes, uint services, IntPtr serviceNames);
    [DllImport("rstrtmgr.dll")]
    static extern int RmGetList(uint handle, out uint needed, ref uint count,
        [In, Out] ProcessInfo[] list, out uint reasons);
    [DllImport("rstrtmgr.dll")]
    static extern int RmEndSession(uint handle);

    static int Main(string[] args)
    {
        if (args.Length != 1 || !File.Exists(args[0])) return 1;
        uint handle;
        int error = RmStartSession(out handle, 0, new StringBuilder(33));
        if (error != 0) return error;
        try
        {
            error = RmRegisterResources(handle, 1, args, 0, IntPtr.Zero, 0, IntPtr.Zero);
            if (error != 0) return error;
            // A process can open the file between the size query and the read.
            uint needed = 0, reasons;
            for (int attempt = 0; attempt < 4 && needed <= 1024; attempt++)
            {
                uint count = needed;
                var list = count == 0 ? null : new ProcessInfo[count];
                error = RmGetList(handle, out needed, ref count, list, out reasons);
                if (error == 234) continue; // ERROR_MORE_DATA
                if (error != 0) return error;
                using (var output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII))
                {
                    for (int i = 0; i < count; i++)
                    {
                        var item = list[i];
                        string name = String.IsNullOrWhiteSpace(item.Name) ? item.Service : item.Name;
                        output.WriteLine(item.Pid + ":" + Convert.ToBase64String(Encoding.Unicode.GetBytes(name ?? "")));
                    }
                }
                return 0;
            }
            return error;
        }
        finally { RmEndSession(handle); }
    }
}
