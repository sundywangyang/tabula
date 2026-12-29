// Windows x64 helper. Reads are the default. Only --restore can issue a Shell move.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static partial class TrashReader
{
    // Shell interfaces in vtable order. Unused slots are never called.
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IShellFolder2 folder);
        void GetParent();
        void GetDisplayName(uint type, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }

    [ComImport, Guid("93F2F68C-1D1B-11D3-A30E-00C04F79ABD1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellFolder2
    {
        void ParseDisplayName();
        [PreserveSig] int EnumObjects(IntPtr owner, uint flags, out IEnumIDList ids);
        void BindToObject();
        void BindToStorage();
        void CompareIDs();
        void CreateViewObject();
        void GetAttributesOf(uint count, ref IntPtr child, ref uint mask);
        void GetUIObjectOf();
        void GetDisplayNameOf(IntPtr child, uint flags, out StrRet str);
        void SetNameOf();
        void GetDefaultSearchGUID();
        void EnumSearches();
        void GetDefaultColumn();
        void GetDefaultColumnState();
        void GetDetailsEx(IntPtr child, ref PropertyKey key, [MarshalAs(UnmanagedType.Struct)] out object value);
    }

    [ComImport, Guid("000214F2-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IEnumIDList
    {
        [PreserveSig] int Next(uint count, out IntPtr child, out uint fetched);
    }

    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PropertyKey { public Guid Category; public uint Id; }

    // STRRET has a pointer-aligned union containing up to 260 ANSI bytes.
    [StructLayout(LayoutKind.Sequential, Size = 272)]
    private struct StrRet { public uint Kind; public IntPtr Data; }

    [DllImport("shell32.dll", PreserveSig = false)]
    private static extern void SHGetKnownFolderItem(ref Guid folder, uint flags, IntPtr token, ref Guid iid, out IShellItem result);

    [DllImport("shlwapi.dll", EntryPoint = "StrRetToStrW", PreserveSig = false)]
    private static extern void StrRetToStr(ref StrRet str, IntPtr child, [MarshalAs(UnmanagedType.LPWStr)] out string value);

    [DllImport("propsys.dll", CharSet = CharSet.Unicode, ExactSpelling = true, PreserveSig = false)]
    private static extern void PSGetPropertyKeyFromName(string name, out PropertyKey result);

    private static IShellFolder2 OpenBin()
    {
        var recycleBin = new Guid("B7534046-3ECB-4C18-BE4E-64CD4CB7D6AC");
        var folderHandler = new Guid("3981E224-F559-11D3-8E3A-00C04F6837D5"); // BHID_SFObject
        Guid itemId = typeof(IShellItem).GUID, folderId = typeof(IShellFolder2).GUID;
        IShellItem item;
        IShellFolder2 folder;
        SHGetKnownFolderItem(ref recycleBin, 0, IntPtr.Zero, ref itemId, out item);
        item.BindToHandler(IntPtr.Zero, ref folderHandler, ref folderId, out folder);
        return folder;
    }

    internal sealed class Entry
    {
        public string recyclePath;
        public string name;
        public string originalPath;
        public long deletedTime;
        public long size;
        public bool isDir;
    }

    private static IEnumerable<Entry> Enumerate(string match = null, Action<IShellFolder2, IntPtr, Entry> found = null)
    {
        const uint allItems = 0x20 | 0x40 | 0x80; // folders, non-folders and hidden
        const uint forParsing = 0x8000, folderMask = 0x20000000;
        IShellFolder2 bin = OpenBin();
        IEnumIDList ids;
        int status = bin.EnumObjects(IntPtr.Zero, allItems, out ids);
        Marshal.ThrowExceptionForHR(status);
        if (status == 1 && ids == null) yield break; // S_FALSE on an empty folder

        PropertyKey fileName, origin, deleted, bytes;
        PSGetPropertyKeyFromName("System.FileName", out fileName);
        PSGetPropertyKeyFromName("System.Recycle.DeletedFrom", out origin);
        PSGetPropertyKeyFromName("System.Recycle.DateDeleted", out deleted);
        PSGetPropertyKeyFromName("System.Size", out bytes);
        for (;;)
        {
            IntPtr child;
            uint fetched;
            status = ids.Next(1, out child, out fetched);
            Marshal.ThrowExceptionForHR(status);
            if (status == 1 && fetched == 0) yield break;
            if (fetched != 1 || child == IntPtr.Zero) throw new InvalidDataException();
            try
            {
                var entry = new Entry();
                StrRet str;
                bin.GetDisplayNameOf(child, forParsing, out str);
                StrRetToStr(ref str, child, out entry.recyclePath);
                if (match != null && !String.Equals(match, entry.recyclePath, StringComparison.OrdinalIgnoreCase)) continue;
                uint attrs = folderMask;
                bin.GetAttributesOf(1, ref child, ref attrs);
                entry.isDir = (attrs & folderMask) != 0;
                object name, dir, date, size;
                bin.GetDetailsEx(child, ref fileName, out name);
                bin.GetDetailsEx(child, ref origin, out dir);
                bin.GetDetailsEx(child, ref deleted, out date);
                bin.GetDetailsEx(child, ref bytes, out size);
                entry.name = (string)name;
                entry.originalPath = String.IsNullOrEmpty((string)dir) || String.IsNullOrEmpty(entry.name)
                    ? null : Path.Combine((string)dir, entry.name);
                // The Shell's VT_DATE is a UTC clock value with DateTimeKind.Unspecified.
                DateTime value = (DateTime)date;
                if (value.Kind == DateTimeKind.Unspecified) value = DateTime.SpecifyKind(value, DateTimeKind.Utc);
                entry.deletedTime = new DateTimeOffset(value).ToUnixTimeMilliseconds();
                entry.size = Convert.ToInt64(size);
                if (String.IsNullOrEmpty(entry.name) || String.IsNullOrEmpty(entry.recyclePath))
                    throw new InvalidDataException();
                if (found != null) found(bin, child, entry);
                yield return entry;
            }
            finally { Marshal.FreeCoTaskMem(child); }
        }
    }

    // Emit the same bounded JSON batches as PowerShell, without a reflective
    // serializer or a second in-memory copy of the complete result.
    private static void Quote(StringBuilder line, string value)
    {
        line.Append('"');
        if (value != null)
        {
            foreach (char c in value)
            {
                if (c == '"' || c == '\\') line.Append('\\').Append(c);
                else if (c < ' ' || char.IsSurrogate(c)) line.Append("\\u").Append(((int)c).ToString("x4"));
                else line.Append(c);
            }
        }
        line.Append('"');
    }

    internal static void WriteBatches(IEnumerable<Entry> entries, TextWriter output)
    {
        var line = new StringBuilder(32768);
        int count = 0;
        foreach (var entry in entries)
        {
            line.Append(count == 0 ? '[' : ',');
            line.Append("{\"itemPath\":"); Quote(line, entry.recyclePath);
            line.Append(",\"name\":"); Quote(line, entry.name);
            line.Append(",\"originalPath\":");
            if (entry.originalPath == null) line.Append("null");
            else Quote(line, entry.originalPath);
            line.Append(",\"deletedTime\":").Append(entry.deletedTime);
            line.Append(",\"size\":").Append(entry.size);
            line.Append(entry.isDir ? ",\"isDirectory\":true}" : ",\"isDirectory\":false}");
            if (++count < 128) continue;
            output.WriteLine(line.Append(']'));
            output.Flush();
            line.Clear();
            count = 0;
        }
        if (count > 0) output.WriteLine(line.Append(']'));
        output.WriteLine("END");
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false), 16384))
            {
                if ((args.Length == 3 || args.Length == 4) && args[0] == "--restore")
                    Restore(args[1], args[2], output, args.Length == 4 ? args[3] : null);
                else WriteBatches(args.Length == 1 && args[0] == "--shell" ? Enumerate() : LocalEntries(LocalBins()), output);
            }
            return 0;
        }
        catch (Exception)
        {
            // Never emit paths on stderr or an END marker after an incomplete scan.
            return 1;
        }
    }
}
