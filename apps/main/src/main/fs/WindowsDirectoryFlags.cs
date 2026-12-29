// Enumerate special flags and, when requested, collect regular file metadata
// without dispatching thousands of asynchronous stat operations in Electron.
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

    // FILE_STAT_BASIC_INFORMATION. Use fresh by-name metadata for ordinary
    // local files, not the potentially stale dates and sizes in directory entries.
    [StructLayout(LayoutKind.Sequential)]
    struct FileStat
    {
        public ulong Id;
        public long Created, Accessed, Modified, Changed, Allocated, Size;
        public FileAttributes Attributes;
        public uint Tag, Links, DeviceType, Characteristics, Reserved;
        public ulong Volume, IdLow, IdHigh;
    }

    [DllImport("api-ms-win-core-file-l2-1-4.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool GetFileInformationByName(string path, int infoClass, out FileStat result, int size);

    static readonly int StatSize = Marshal.SizeOf(typeof(FileStat));
    const FileAttributes Ordinary = FileAttributes.Normal | FileAttributes.Archive | FileAttributes.ReadOnly;

    static double Milliseconds(long ticks)
    {
        // Use the same split into whole seconds and subsecond nanoseconds as Node.
        long epoch = ticks - 116444736000000000L;
        return (epoch / 10000000) * 1000.0 + (epoch % 10000000) / 10000.0;
    }

    static void WriteStat(BinaryWriter output, string parent, string name)
    {
        const int FileStatBasicByNameInfo = 3;
        const int Disk = 7;
        FileStat file;
        if (!GetFileInformationByName(parent + name, FileStatBasicByNameInfo, out file, StatSize)
            || file.DeviceType != Disk || (file.Attributes & ~Ordinary) != 0
            || file.Id == 0 || file.IdHigh != 0 || file.Id != file.IdLow
            || file.Created <= 0 || file.Changed <= 0 || file.Modified <= 0 || file.Accessed <= 0)
            return;
        // UTF-16 name byte length and name, then a fixed 54-byte record.
        byte[] bytes = Encoding.Unicode.GetBytes(name);
        output.Write((ushort)bytes.Length);
        output.Write(bytes);
        output.Write((ushort)(((file.Attributes & FileAttributes.ReadOnly) != 0) ? 33060 : 33206));
        output.Write((uint)file.Volume);
        output.Write((double)file.Id);
        output.Write((double)file.Size);
        output.Write(Milliseconds(file.Created));
        output.Write(Milliseconds(file.Accessed));
        output.Write(Milliseconds(file.Modified));
        output.Write(Milliseconds(file.Changed));
    }

    static bool IsLocalDrive(string parent)
    {
        // A namespaced UNC or device path must keep the original reader.
        return parent.StartsWith(@"\\?\") && parent.Length >= 7 && parent[5] == ':' &&
            new DriveInfo(parent.Substring(4, 3)).DriveType == DriveType.Fixed;
    }

    static int ReadListing(Stream stream, IntPtr search, ref FindData data, string parent)
    {
        using (var flags = new StringWriter(System.Globalization.CultureInfo.InvariantCulture))
        using (var output = new BinaryWriter(stream))
        {
            bool query = IsLocalDrive(parent);
            do
            {
                if (query && (data.Attributes & ~Ordinary) == 0)
                {
                    try { WriteStat(output, parent, data.Name); }
                    catch (EntryPointNotFoundException) { query = false; }
                    catch (DllNotFoundException) { query = false; }
                }
                else WriteFlags(flags, ref data);
            } while (FindNextFile(search, out data));
            if (Marshal.GetLastWin32Error() != 18) return 1;
            output.Write((ushort)0);
            flags.WriteLine(".");
            output.Write(Encoding.ASCII.GetBytes(flags.ToString()));
            return 0;
        }
    }

    static int Main(string[] args)
    {
        if (args.Length != 1 && (args.Length != 2 || args[1] != "--metadata")) return 1;
        FindData data;
        // FindExInfoBasic skips short names, FIND_FIRST_EX_LARGE_FETCH batches enumeration.
        IntPtr search = FindFirstFileEx(args[0], 1, out data, 0, IntPtr.Zero, 2);
        if (search == new IntPtr(-1)) return 1;
        try
        {
            if (args.Length == 2)
                return ReadListing(new BufferedStream(Console.OpenStandardOutput(), 65536), search,
                    ref data, args[0].Substring(0, args[0].Length - 1));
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
