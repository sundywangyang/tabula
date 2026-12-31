// Enumerate special flags and, when requested, collect regular file metadata
// without dispatching thousands of asynchronous stat operations in Electron.
using System;
using System.IO;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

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

    static bool ReadStat(string path, out FileStat file)
    {
        const int FileStatBasicByNameInfo = 3;
        const int Disk = 7;
        return GetFileInformationByName(path, FileStatBasicByNameInfo, out file, StatSize)
            && file.DeviceType == Disk && (file.Attributes & ~Ordinary) == 0
            && file.Id != 0 && file.IdHigh == 0 && file.Id == file.IdLow
            && file.Created > 0 && file.Changed > 0 && file.Modified > 0 && file.Accessed > 0;
    }

    static readonly Encoding StrictUnicode = new UnicodeEncoding(false, false, true);

    static void WriteStat(BinaryWriter output, string name, ref FileStat file, byte[] bytes, MemoryStream names)
    {
        if (names == null)
        {
            int length = Encoding.Unicode.GetBytes(name, 0, name.Length, bytes, 0);
            output.Write((ushort)length);
            output.Write(bytes, 0, length);
        }
        else
        {
            // Preserve the same order as the records, including across batches.
            int length = StrictUnicode.GetBytes(name, 0, name.Length, bytes, 0);
            bytes[length] = bytes[length + 1] = 0;
            names.Write(bytes, 0, length + 2);
        }
        output.Write((ushort)(((file.Attributes & FileAttributes.ReadOnly) != 0) ? 33060 : 33206));
        output.Write((uint)file.Volume);
        output.Write((double)file.Id);
        output.Write((double)file.Size);
        output.Write(Milliseconds(file.Created));
        output.Write(Milliseconds(file.Accessed));
        output.Write(Milliseconds(file.Modified));
        output.Write(Milliseconds(file.Changed));
    }

    // Query batches in parallel with enumeration. A batch owns its buffers
    // until the enumerating thread writes it to stdout in directory order.
    sealed class StatBatch
    {
        readonly string[] names = new string[512];
        readonly FileStat[] files = new FileStat[512];
        int count;
        Task query;

        public bool Add(string name)
        {
            names[count++] = name;
            return count == names.Length;
        }

        public void Start(string parent)
        {
            query = Task.Factory.StartNew(() => {
                try
                {
                    for (int i = 0; i < count; ++i)
                        if (!ReadStat(parent + names[i], out files[i])) files[i].Id = 0;
                }
                // Older Windows builds still return flags for special files.
                catch (EntryPointNotFoundException) { count = 0; }
                catch (DllNotFoundException) { count = 0; }
            });
        }

        public int Write(BinaryWriter output, byte[] bytes, MemoryStream fileNames)
        {
            query.Wait();
            int written = 0;
            for (int i = 0; i < count; ++i)
            {
                if (files[i].Id == 0) continue;
                WriteStat(output, names[i], ref files[i], bytes, fileNames);
                written++;
            }
            count = 0;
            return written;
        }
    }

    static bool IsLocalDrive(string parent)
    {
        // A namespaced UNC or device path must keep the original reader.
        return parent.StartsWith(@"\\?\") && parent.Length >= 7 && parent[5] == ':' &&
            new DriveInfo(parent.Substring(4, 3)).DriveType == DriveType.Fixed;
    }

    // 54-byte records, UTF-16 names and 8-byte footer. Match the IPC reader limit.
    static bool TooLarge(int count, MemoryStream names)
    {
        return names != null && count * 54L + names.Length + 8 > 32 * 1024 * 1024;
    }

    static int ReadListing(Stream stream, IntPtr search, ref FindData data, string parent, bool filesOnly)
    {
        using (var names = filesOnly ? new MemoryStream() : null)
        using (var flags = new StringWriter(System.Globalization.CultureInfo.InvariantCulture))
        using (var output = new BinaryWriter(stream))
        {
            int limit = Math.Min(8, Environment.ProcessorCount);
            var pending = new Queue<StatBatch>();
            var bytes = new byte[520];
            var batch = IsLocalDrive(parent) ? new StatBatch() : null;
            int expected = 0, written = 0;
            if (filesOnly && batch == null) return 1;
            do
            {
                if (data.Name == "." || data.Name == "..") continue;
                if (batch == null || (data.Attributes & ~Ordinary) != 0)
                {
                    if (filesOnly) return 1;
                    WriteFlags(flags, ref data);
                    continue;
                }
                expected++;
                if (batch.Add(data.Name))
                {
                    batch.Start(parent);
                    pending.Enqueue(batch);
                    if (pending.Count == limit)
                    {
                        batch = pending.Dequeue();
                        written += batch.Write(output, bytes, names);
                        if (TooLarge(written, names)) return 1;
                    }
                    else batch = new StatBatch();
                }
            } while (FindNextFile(search, out data));
            if (Marshal.GetLastWin32Error() != 18) return 1;
            if (batch != null)
            {
                batch.Start(parent);
                pending.Enqueue(batch);
            }
            while (pending.Count != 0) written += pending.Dequeue().Write(output, bytes, names);
            if (filesOnly)
            {
                // A successful exit certifies that EVERY enumerated name had
                // a fresh ordinary file stat, including the final partial batch.
                if (written != expected || TooLarge(written, names)) return 1;
                names.WriteTo(stream);
                output.Write(written);
                output.Write(0x314C4654); // TFL1
                return 0;
            }
            output.Write((ushort)0);
            flags.WriteLine(".");
            output.Write(Encoding.ASCII.GetBytes(flags.ToString()));
            return 0;
        }
    }

    static int Main(string[] args)
    {
        bool filesOnly = args.Length == 2 && args[1] == "--files";
        if (args.Length != 1 && !filesOnly && (args.Length != 2 || args[1] != "--metadata")) return 1;
        FindData data;
        // FindExInfoBasic skips short names, FIND_FIRST_EX_LARGE_FETCH batches enumeration.
        IntPtr search = FindFirstFileEx(args[0], 1, out data, 0, IntPtr.Zero, 2);
        if (search == new IntPtr(-1)) return 1;
        try
        {
            if (args.Length == 2)
                return ReadListing(new BufferedStream(Console.OpenStandardOutput(), 65536), search,
                    ref data, args[0].Substring(0, args[0].Length - 1), filesOnly);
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
