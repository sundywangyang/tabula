// One pass over a large Windows directory. Only entries with extra attributes
// cross the pipe; ordinary files do not become Win32 metadata objects in V8.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

static class TabulaDirectoryFlags
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)]
    struct FindData
    {
        public FileAttributes Attributes;
        public long Created, Accessed, Modified;
        public uint SizeHigh, SizeLow, Tag, Reserved;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string ShortName;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr FindFirstFileEx(string pattern, int level, out FindData data, int search, IntPtr filter, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool FindNextFile(IntPtr search, out FindData data);
    [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr search);

    const FileAttributes RecallOnOpen = (FileAttributes)0x40000;
    const FileAttributes Pinned = (FileAttributes)0x80000;
    const FileAttributes Unpinned = (FileAttributes)0x100000;
    const FileAttributes RecallOnDataAccess = (FileAttributes)0x400000;

    static void WriteFlags(TextWriter output, ref FindData data)
    {
        var attrs = data.Attributes;
        bool online = (attrs & (FileAttributes.Offline | RecallOnOpen | RecallOnDataAccess)) != 0;
        bool local = (attrs & (Pinned | Unpinned)) != 0 ||
            ((attrs & FileAttributes.ReparsePoint) != 0 && (data.Tag & 0xffff0fff) == 0x9000001a);
        if (!online && !local && (attrs & (FileAttributes.Hidden | FileAttributes.System)) == 0) return;
        if (data.Name == "." || data.Name == "..") return;
        int state = ((attrs & FileAttributes.Hidden) != 0 ? 1 : 0) |
                    ((attrs & FileAttributes.System) != 0 ? 2 : 0) |
                    (online ? 4 : local ? 8 : 0);
        output.Write(state);
        output.Write(':');
        if (online)
        {
            output.Write(((ulong)data.SizeHigh << 32) | data.SizeLow);
            output.Write(':');
            output.Write((data.Modified - 116444736000000000L) / 10000);
            output.Write(':');
        }
        output.WriteLine(Convert.ToBase64String(Encoding.Unicode.GetBytes(data.Name)));
    }

    static int Main(string[] args)
    {
        if (args.Length != 1) return 1;
        FindData data;
        // FindExInfoBasic skips short names, FIND_FIRST_EX_LARGE_FETCH batches enumeration.
        IntPtr search = FindFirstFileEx(args[0], 1, out data, 0, IntPtr.Zero, 2);
        if (search == new IntPtr(-1)) return 1;
        try
        {
            using (var output = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII, 16384))
            {
                do { WriteFlags(output, ref data); } while (FindNextFile(search, out data));
                if (Marshal.GetLastWin32Error() != 18) return 1; // ERROR_NO_MORE_FILES
                output.WriteLine(".");
            }
            return 0;
        }
        catch (Exception) { return 1; }
        finally { FindClose(search); }
    }
}
