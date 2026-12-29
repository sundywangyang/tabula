// Restore through the Recycle Bin's Shell item. Never edit $I/$R pairs ourselves.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static partial class TrashReader
{
    [DllImport("shell32.dll", PreserveSig = false)]
    private static extern void SHCreateItemWithParent(IntPtr pidlParent, IShellFolder2 parent,
        IntPtr child, ref Guid iid, out IShellItem item);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, PreserveSig = false)]
    private static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

    // COM vtable order. Only methods with parameters below are called.
    [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileOperation
    {
        void Advise(); void Unadvise();
        void SetOperationFlags(uint flags);
        void SetProgressMessage(); void SetProgressDialog(); void SetProperties(); void SetOwnerWindow();
        void ApplyPropertiesToItem(); void ApplyPropertiesToItems(); void RenameItem(); void RenameItems();
        void MoveItem(IShellItem source, IShellItem parent, [MarshalAs(UnmanagedType.LPWStr)] string name, IMoveSink sink);
        void MoveItems(); void CopyItem(); void CopyItems(); void DeleteItem(); void DeleteItems(); void NewItem();
        [PreserveSig] int PerformOperations();
        void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)] out bool aborted);
    }

    [ComVisible(true), Guid("04B0F1A7-9490-44BC-96E1-4296A31252E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMoveSink
    {
        void StartOperations();
        void FinishOperations(int result);
        void PreRenameItem(uint flags, IntPtr source, IntPtr name);
        void PostRenameItem(uint flags, IntPtr source, IntPtr name, int result, IntPtr created);
        void PreMoveItem(uint flags, IntPtr source, IntPtr parent, IntPtr name);
        void PostMoveItem(uint flags, IntPtr source, IntPtr parent, IntPtr name, int result, IntPtr created);
        void PreCopyItem(uint flags, IntPtr source, IntPtr parent, IntPtr name);
        void PostCopyItem(uint flags, IntPtr source, IntPtr parent, IntPtr name, int result, IntPtr created);
        void PreDeleteItem(uint flags, IntPtr source);
        void PostDeleteItem(uint flags, IntPtr source, int result, IntPtr created);
        void PreNewItem(uint flags, IntPtr parent, IntPtr name);
        void PostNewItem(uint flags, IntPtr parent, IntPtr name, IntPtr template, uint attributes, int result, IntPtr created);
        void UpdateProgress(uint total, uint completed);
        void ResetTimer(); void PauseTimer(); void ResumeTimer();
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class MoveSink : IMoveSink
    {
        public int Result;
        public string Path;
        public void StartOperations() {}
        public void FinishOperations(int result) { if (result < 0 && Result >= 0) Result = result; }
        public void PreRenameItem(uint f, IntPtr s, IntPtr n) {}
        public void PostRenameItem(uint f, IntPtr s, IntPtr n, int hr, IntPtr c) {}
        public void PreMoveItem(uint f, IntPtr s, IntPtr p, IntPtr n) {}
        public void PostMoveItem(uint f, IntPtr s, IntPtr p, IntPtr n, int hr, IntPtr created)
        {
            Result = hr;
            if (hr < 0 || created == IntPtr.Zero) return;
            const uint fileSystemPath = 0x80058000;
            var item = (IShellItem)Marshal.GetObjectForIUnknown(created);
            item.GetDisplayName(fileSystemPath, out Path);
        }
        public void PreCopyItem(uint f, IntPtr s, IntPtr p, IntPtr n) {}
        public void PostCopyItem(uint f, IntPtr s, IntPtr p, IntPtr n, int hr, IntPtr c) {}
        public void PreDeleteItem(uint f, IntPtr s) {}
        public void PostDeleteItem(uint f, IntPtr s, int hr, IntPtr c) {}
        public void PreNewItem(uint f, IntPtr p, IntPtr n) {}
        public void PostNewItem(uint f, IntPtr p, IntPtr n, IntPtr t, uint a, int hr, IntPtr c) {}
        public void UpdateProgress(uint total, uint completed) {}
        public void ResetTimer() {}
        public void PauseTimer() {}
        public void ResumeTimer() {}
    }

    private static IShellItem ResolveItem(string path)
    {
        var iid = typeof(IShellItem).GUID;
        IShellItem item;
        SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out item);
        return item;
    }

    private static string Move(IShellItem source, string original)
    {
        if (File.Exists(original) || Directory.Exists(original))
            throw new COMException("Destination occupied", unchecked((int)0x800700b7));
        var folder = ResolveItem(Path.GetDirectoryName(original));
        var operation = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(
            new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));
        // Do not auto-confirm a replacement or merge. A name created *after*
        // preflight must result in a separate sibling or a failed operation.
        const uint silent = 4, renameOnCollision = 8, noErrorUI = 0x400, noConnectedElements = 0x2000,
            earlyFailure = 0x100000, preserveExtensions = 0x200000;
        operation.SetOperationFlags(silent | renameOnCollision | noErrorUI | noConnectedElements | earlyFailure | preserveExtensions);
        var sink = new MoveSink();
        operation.MoveItem(source, folder, Path.GetFileName(original), sink);
        int status = operation.PerformOperations();
        bool aborted;
        operation.GetAnyOperationsAborted(out aborted);
        Marshal.ThrowExceptionForHR(sink.Result);
        Marshal.ThrowExceptionForHR(status);
        if (aborted) throw new OperationCanceledException();
        if (String.IsNullOrEmpty(sink.Path)) throw new IOException("Shell did not return a destination");
        return sink.Path;
    }

    internal static string KeepBoth(string directory, string original, bool isDirectory)
    {
        string name = Path.GetFileName(original);
        string ext = isDirectory ? "" : Path.GetExtension(name);
        string stem = name.Substring(0, name.Length - ext.Length);
        string target = Path.Combine(directory, name);
        for (int i = 2; File.Exists(target) || Directory.Exists(target); ++i)
            target = Path.Combine(directory, stem + " (" + i + ")" + ext);
        return target;
    }

    private static void Restore(string itemPath, string expected, TextWriter output, string directory)
    {
        try
        {
            IShellItem source = null;
            // Resolve the exact recycled PIDL and original name from the current
            // user's Shell folder. A chosen directory never supplies the file name.
            foreach (var entry in Enumerate(itemPath, (bin, child, item) => {
                if (!String.Equals(item.originalPath, expected, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                var iid = typeof(IShellItem).GUID;
                SHCreateItemWithParent(IntPtr.Zero, bin, child, ref iid, out source);
            }))
            {
                string target = directory == null ? entry.originalPath :
                    KeepBoth(directory, entry.originalPath, Directory.Exists(itemPath));
                string path = Move(source, target);
                var json = new StringBuilder("{\"restoredPath\":");
                Quote(json, path);
                output.WriteLine(json.Append('}'));
                return;
            }
            throw new FileNotFoundException();
        }
        catch (Exception ex)
        {
            int hr = ex is OperationCanceledException ? unchecked((int)0x800704c7) :
                ex is InvalidDataException ? unchecked((int)0x8007000d) : ex.HResult;
            output.WriteLine("{\"error\":\"" + hr.ToString("X8") + "\"}");
        }
    }
}
