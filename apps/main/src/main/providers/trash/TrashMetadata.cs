// Local Windows recycle-bin metadata. Only the current user's paired $I records
// are read. A rejected snapshot is never combined with a Shell scan.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

internal static partial class TrashReader
{
    // SHFILEINFOW on x64. Only dwAttributes is requested.
    [StructLayout(LayoutKind.Sequential, Size = 696)]
    private struct ShellInfo { public IntPtr Icon; public int Index; public uint Attributes; }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SHGetFileInfo(string path, uint attributes, ref ShellInfo info, uint size, uint flags);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateFile(string path, uint access, uint share,
        IntPtr security, uint creation, uint flags, IntPtr template);

    [DllImport("kernel32.dll")]
    private static extern bool ReadFile(SafeFileHandle handle, [Out] byte[] data, int capacity, out int read, IntPtr overlapped);

    // Archives can be virtual Shell folders. Resolve each extension once per scan.
    private sealed class Kind
    {
        public string Sample;
        public bool Folder;
        public void Query()
        {
            const uint folderMask = 0x20000000, attributesOnly = 0x800 | 0x20000;
            var info = new ShellInfo { Attributes = folderMask };
            if (SHGetFileInfo(Sample, 0, ref info, (uint)Marshal.SizeOf(info), attributesOnly) == IntPtr.Zero)
                throw new InvalidDataException();
            Folder = (info.Attributes & folderMask) != 0;
            Sample = null;
        }
    }

    private static readonly UnicodeEncoding Utf16 = new UnicodeEncoding(false, false, true);

    // Version 2: version, size, UTC FILETIME, UTF-16 code-unit count (including NUL), path.
    // Older records and long paths are deliberately left to the Shell.
    internal static Entry ParseRecord(byte[] data, int length, string recycled, bool isDirectory)
    {
        if (length < 38 || length > data.Length || BitConverter.ToInt64(data, 0) != 2 ||
            (length & 1) != 0 || BitConverter.ToInt32(data, 24) != (length - 28) / 2 ||
            BitConverter.ToUInt16(data, length - 2) != 0) throw new InvalidDataException();
        string path = Utf16.GetString(data, 28, length - 30);
        int split = path.LastIndexOf('\\');
        if (path.Length < 4 || path[1] != ':' || path[2] != '\\' || split < 2 || split == path.Length - 1 ||
            Char.ToUpperInvariant(path[0]) != Char.ToUpperInvariant(recycled[0]) || path.IndexOf('\0') >= 0 ||
            path.IndexOf('/') >= 0 || path.Contains("\\..\\") || path.Contains("\\.\\"))
            throw new InvalidDataException();
        long size = BitConverter.ToInt64(data, 8);
        long ticks = BitConverter.ToInt64(data, 16);
        if (size < 0 || ticks <= 0) throw new InvalidDataException();
        var utc = DateTime.FromFileTimeUtc(ticks);
        return new Entry {
            recyclePath = recycled,
            name = path.Substring(split + 1),
            originalPath = path,
            // Shell dates have second precision. Keep the same ordering for ties.
            deletedTime = new DateTimeOffset(utc).ToUnixTimeSeconds() * 1000,
            size = size,
            isDir = isDirectory,
        };
    }

    [ThreadStatic] private static byte[] buffer;

    private static Entry ReadOne(string metadata, string path, bool folder)
    {
        const uint read = 0x80000000, shareAll = 7, openExisting = 3, openReparsePoint = 0x00200000;
        if (buffer == null) buffer = new byte[4096];
        using (var handle = CreateFile(metadata, read, shareAll, IntPtr.Zero, openExisting, openReparsePoint, IntPtr.Zero))
        {
            int length;
            if (handle.IsInvalid || !ReadFile(handle, buffer, buffer.Length, out length, IntPtr.Zero) ||
                length == buffer.Length) throw new IOException();
            return ParseRecord(buffer, length, path, folder);
        }
    }

    // WIN32_FIND_DATAW. Use basic directory entries instead of allocating a
    // FileSystemInfo and full path for every index and payload.
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4, Size = 592)]
    private struct FindData
    {
        public FileAttributes Attributes;
        private System.Runtime.InteropServices.ComTypes.FILETIME created, accessed, modified;
        private uint lengthHigh, lengthLow, reserved0, reserved1;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr FindFirstFileEx(string pattern, int level, out FindData data,
        int search, IntPtr filter, uint flags);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool FindNextFile(IntPtr handle, out FindData data);

    [DllImport("kernel32.dll")]
    private static extern bool FindClose(IntPtr handle);

    private static IEnumerable<FindData> IndexNames(string prefix)
    {
        const int basicInfo = 1, noMoreFiles = 18;
        FindData data;
        IntPtr find = FindFirstFileEx(prefix + "*", basicInfo, out data, 0, IntPtr.Zero, 0);
        if (find == new IntPtr(-1)) throw new IOException();
        try
        {
            do { yield return data; } while (FindNextFile(find, out data));
            if (Marshal.GetLastWin32Error() != noMoreFiles) throw new IOException();
        }
        finally { FindClose(find); }
    }

    private struct Payload
    {
        public string Name;
        public Kind Type;
    }

    private static IEnumerable<DirectoryInfo> LocalBins()
    {
        string sid;
        using (var user = WindowsIdentity.GetCurrent()) sid = user.User.Value;
        var drives = DriveInfo.GetDrives();
        Array.Reverse(drives); // Preserve Shell order for items with the same deletion time.
        foreach (var drive in drives)
        {
            var type = drive.DriveType;
            if (type != DriveType.Fixed && type != DriveType.Removable) continue;
            foreach (var bin in drive.RootDirectory.EnumerateDirectories("$Recycle.Bin", SearchOption.TopDirectoryOnly))
            {
                if ((bin.Attributes & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
                var dir = new DirectoryInfo(Path.Combine(bin.FullName, sid));
                FileAttributes attrs;
                try { attrs = File.GetAttributes(dir.FullName); }
                catch (DirectoryNotFoundException) { continue; }
                catch (FileNotFoundException) { continue; }
                if ((attrs & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != FileAttributes.Directory)
                    throw new InvalidDataException();
                yield return dir;
            }
        }
    }

    internal static IEnumerable<Entry> LocalEntries(IEnumerable<DirectoryInfo> bins)
    {
        var types = new Dictionary<string, Kind>(StringComparer.OrdinalIgnoreCase);
        var folder = new Kind { Folder = true };
        var workers = new ParallelOptions { MaxDegreeOfParallelism = 4 };
        var stamps = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
        foreach (var dir in bins)
        {
            stamps.Add(dir.FullName, dir.LastWriteTimeUtc);
            var metadata = new List<string>();
            var targets = new Dictionary<string, Payload>(StringComparer.OrdinalIgnoreCase);
            var pending = new List<Kind>();
            string prefix = dir.FullName + Path.DirectorySeparatorChar;
            foreach (var file in IndexNames(prefix))
            {
                // Bound the temporary name index. Larger bins use the streaming Shell reader.
                if (metadata.Count + targets.Count >= 65536) throw new InvalidDataException();
                string name = file.Name;
                if (name.Length <= 2 || name[0] != '$') continue;
                if ((file.Attributes & FileAttributes.ReparsePoint) != 0) throw new InvalidDataException();
                if (name.StartsWith("$I", StringComparison.OrdinalIgnoreCase))
                {
                    if ((file.Attributes & FileAttributes.Directory) != 0) throw new InvalidDataException();
                    metadata.Add(name);
                }
                else if (name.StartsWith("$R", StringComparison.OrdinalIgnoreCase))
                {
                    Kind kind = folder;
                    if ((file.Attributes & FileAttributes.Directory) == 0)
                    {
                        string ext = Path.GetExtension(name);
                        bool shortcut = ext.Equals(".lnk", StringComparison.OrdinalIgnoreCase) ||
                                        ext.Equals(".url", StringComparison.OrdinalIgnoreCase);
                        if (shortcut || !types.TryGetValue(ext, out kind))
                        {
                            kind = new Kind { Sample = prefix + name };
                            pending.Add(kind);
                            if (!shortcut) types.Add(ext, kind);
                        }
                    }
                    targets.Add(name.Substring(2), new Payload { Name = name, Type = kind });
                }
            }
            Parallel.ForEach(pending, workers, kind => kind.Query());

            // The input order is stable even if the reads finish out of order.
            const int chunk = 128;
            var entries = new Entry[chunk];
            for (int start = 0; start < metadata.Count; start += chunk)
            {
                int count = Math.Min(chunk, metadata.Count - start);
                Parallel.For(0, count, workers, i => {
                    string name = metadata[start + i];
                    Payload target;
                    entries[i] = targets.TryGetValue(name.Substring(2), out target)
                        ? ReadOne(prefix + name, prefix + target.Name, target.Type.Folder) : null;
                });
                for (int i = 0; i < count; i++) if (entries[i] != null) yield return entries[i];
            }
        }
        // Changed membership or a remounted drive invalidates this snapshot before END.
        foreach (var dir in bins)
        {
            dir.Refresh();
            DateTime stamp;
            if (!dir.Exists || !stamps.TryGetValue(dir.FullName, out stamp) || stamp != dir.LastWriteTimeUtc)
                throw new IOException();
            stamps.Remove(dir.FullName);
        }
        if (stamps.Count != 0) throw new IOException();
    }
}