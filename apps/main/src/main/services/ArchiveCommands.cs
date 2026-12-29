// Query Explorer in a separate STA process: shell extensions can block, crash
// or populate their submenu only on WM_INITMENUPOPUP (notably NanaZip).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

static class ArchiveCommands
{
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe")]
    interface IShellItem
    {
        void BindToHandler(IntPtr context, ref Guid bhid, ref Guid iid, out IContextMenu menu);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214e4-0000-0000-c000-000000000046")]
    interface IContextMenu
    {
        [PreserveSig] int QueryContextMenu(IntPtr menu, uint index, uint first, uint last, uint flags);
        void InvokeCommand(ref CommandInfo data);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214f4-0000-0000-c000-000000000046")]
    interface IContextMenu2
    {
        void QueryContextMenu();
        void InvokeCommand();
        void GetCommandString();
        [PreserveSig] int HandleMenuMsg(uint message, IntPtr wParam, IntPtr lParam);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("b63ea76d-1f85-456f-a19c-48159efa858b")]
    interface IShellItemArray {}

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("a08ce4d0-fa25-44ab-b57c-c7b1c323e0b9")]
    interface IExplorerCommand
    {
        [PreserveSig] int GetTitle(IShellItemArray items, [MarshalAs(UnmanagedType.LPWStr)] out string title);
        void GetIcon();
        void GetToolTip();
        void GetCanonicalName();
        [PreserveSig] int GetState(IShellItemArray items, int allowSlow, out uint state);
        void Invoke(IShellItemArray items, IntPtr context);
        void GetFlags();
        [PreserveSig] int EnumSubCommands(out IEnumExplorerCommand commands);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("a88826f8-186f-4987-aade-ea0cef8fbfe8")]
    interface IEnumExplorerCommand
    {
        [PreserveSig] int Next(uint count, out IExplorerCommand command, out uint fetched);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct CommandInfo
    {
        public int size, mask;
        public IntPtr hwnd, verb, parameters, directory;
        public int show, hotKey;
        public IntPtr icon;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);
    [DllImport("shell32.dll")]
    static extern int SHCreateShellItemArrayFromShellItem(IShellItem item, ref Guid iid, out IShellItemArray items);
    [DllImport("ole32.dll")]
    static extern int CoCreateInstance(ref Guid cls, IntPtr outer, uint context, ref Guid iid, out IExplorerCommand command);
    [DllImport("user32.dll")] static extern IntPtr CreatePopupMenu();
    [DllImport("user32.dll")] static extern bool DestroyMenu(IntPtr menu);
    [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
    [DllImport("user32.dll")] static extern int GetMenuItemID(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern uint GetMenuState(IntPtr menu, int index, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetMenuString(IntPtr menu, int index, StringBuilder text, int max, uint flags);

    const uint ByPosition = 0x400, InitMenuPopup = 0x117;
    const int First = 1, Last = 0x7fff;
    const int NoAsync = 0x100;

    static string Caption(IntPtr menu, int index)
    {
        var text = new StringBuilder(1024);
        int length = GetMenuString(menu, index, text, text.Capacity, ByPosition);
        if (length == 0 || length >= text.Capacity - 1) return "";
        return Clean(text.ToString());
    }

    static string Clean(string text)
    {
        var label = (text ?? "").Split('\t')[0].Trim();
        if (Regex.IsMatch(label, @"[\x00-\x1f]")) return "";
        // Windows tools differ on whether they escape literal '&' in filenames.
        return Regex.Replace(label, @"\(&[a-z0-9]\)$|^&", "", RegexOptions.IgnoreCase).Replace("&&", "&").Trim();
    }

    // Accept only enabled extraction actions. Never expose arbitrary verbs,
    // numeric command IDs, compression, deletion or sharing operations to IPC.
    const string ExtractVerb = @"(?:快速|智能)?(?:解[压壓](?:[缩縮])?|提取|解[檔档])(?:文件|[档檔]案)?";
    const string Here = @"(?:[当當]前(?:位置|目[录錄]|文件[夹夾]|[资資]料[夹夾])|[这這][里裡]|此[处處]|here)(?:\s*[（(](?:智能|smart)[）)])?";
    const string Folder = @"[""“「]?[^\\/]+\\[""”」]?";
    static readonly Regex Extract = new Regex(
        @"^(?:(?:" + ExtractVerb + @"(?:到|至)?|extract(?:\s+files?|\s+to)?)\s*(?:\.{3}|…|" + Here + @")" +
        @"|(?:" + ExtractVerb + @"(?:到|至)|extract\s+to)\s*" + Folder + @")$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    static string Token(string path, string tool, string label)
    {
        using (var hash = SHA256.Create())
        {
            byte[] input = Encoding.UTF8.GetBytes(path + "\0" + tool + "\0" + label);
            return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
        }
    }

    sealed class Entry
    {
        public string Tool, Label;
        public Action Invoke;
    }

    // Windows can omit packaged extensions from the legacy menu altogether.
    // Use NanaZip's registered FileExplorerContextMenus COM class in that case.
    // The extension still controls which actions are present for this file.
    static List<Entry> NanaZip(IShellItem item)
    {
        var entries = new List<Entry>();
        Guid cls = new Guid("cae3f1d4-7765-4d98-a060-52cd14d56eab");
        Guid iid = typeof(IExplorerCommand).GUID;
        IExplorerCommand extension;
        const uint LocalServer = 4;
        if (CoCreateInstance(ref cls, IntPtr.Zero, LocalServer, ref iid, out extension) < 0) return entries;
        iid = typeof(IShellItemArray).GUID;
        IShellItemArray selection;
        if (SHCreateShellItemArrayFromShellItem(item, ref iid, out selection) < 0) return entries;
        uint state, count;
        string tool;
        IEnumExplorerCommand commands;
        if (extension.GetState(selection, 1, out state) != 0 || (state & 3) != 0 ||
            extension.GetTitle(selection, out tool) != 0 || Clean(tool) != "NanaZip" ||
            extension.EnumSubCommands(out commands) != 0 || commands == null) return entries;
        IExplorerCommand next;
        while (commands.Next(1, out next, out count) == 0 && count == 1)
        {
            var command = next;
            string title;
            if (command == null || command.GetState(selection, 1, out state) != 0 || (state & 3) != 0 ||
                command.GetTitle(selection, out title) != 0) continue;
            string label = Clean(title);
            if (Extract.IsMatch(label))
                entries.Add(new Entry { Tool = "NanaZip", Label = label, Invoke = () => command.Invoke(selection, IntPtr.Zero) });
        }
        return entries;
    }

    static void InvokeMenu(IContextMenu menu, int id)
    {
        var info = new CommandInfo {
            size = Marshal.SizeOf(typeof(CommandInfo)), mask = NoAsync,
            verb = new IntPtr(id - First), show = 1
        };
        menu.InvokeCommand(ref info);
    }

    static int Run(IShellItem item, IContextMenu menu, string path, string requested)
    {
        IntPtr root = CreatePopupMenu();
        if (root == IntPtr.Zero) return 1;
        try
        {
            Marshal.ThrowExceptionForHR(menu.QueryContextMenu(root, 0, First, Last, 0));
            var dynamicMenu = menu as IContextMenu2;
            var entries = new List<Entry>();
            for (int i = 0; i < GetMenuItemCount(root); i++)
            {
                IntPtr sub = GetSubMenu(root, i);
                if (sub == IntPtr.Zero || (GetMenuState(root, i, ByPosition) & 3) != 0) continue;
                string tool = Caption(root, i);
                if (tool.Length == 0) continue;
                // Don't initialize unrelated dynamic menus like Send To or network shares.
                if (dynamicMenu != null && Regex.IsMatch(tool, @"zip|rar|archiv|[压壓]|提取", RegexOptions.IgnoreCase))
                    dynamicMenu.HandleMenuMsg(InitMenuPopup, sub, new IntPtr(i));
                for (int j = 0; j < GetMenuItemCount(sub); j++)
                {
                    int id = GetMenuItemID(sub, j);
                    if (id < First || id > Last || (GetMenuState(sub, j, ByPosition) & 3) != 0) continue;
                    string label = Caption(sub, j);
                    if (!Extract.IsMatch(label)) continue;
                    entries.Add(new Entry { Tool = tool, Label = label, Invoke = () => InvokeMenu(menu, id) });
                }
            }
            if (!entries.Any(e => e.Tool == "NanaZip"))
            {
                try { entries.InsertRange(0, NanaZip(item)); }
                catch (COMException) { /* A broken registration must not hide the other tools. */ }
            }
            var commands = entries.GroupBy(e => Token(path, e.Tool, e.Label)).Where(group => group.Count() == 1);
            if (requested == null)
            {
                using (var writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)))
                    foreach (var group in commands)
                        writer.WriteLine(group.Key + "\t" + group.First().Tool + "\t" + group.First().Label);
                return 0;
            }
            // Re-resolve by exact archive, extension submenu and action caption.
            // Shell offsets change with every menu and are valid only until DestroyMenu.
            var selected = commands.FirstOrDefault(group => group.Key == requested);
            if (selected == null) return 2;
            selected.First().Invoke();
            return 0;
        }
        finally { DestroyMenu(root); }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length < 1 || args.Length > 2 || !File.Exists(args[0])) return 1;
        IShellItem item = null;
        IContextMenu menu = null;
        try
        {
            Guid iid = typeof(IShellItem).GUID;
            Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(args[0], IntPtr.Zero, ref iid, out item));
            Guid uiObject = new Guid("3981e225-f559-11d3-8e3a-00c04f6837d5");
            iid = typeof(IContextMenu).GUID;
            item.BindToHandler(IntPtr.Zero, ref uiObject, ref iid, out menu);
            return Run(item, menu, args[0], args.Length == 2 ? args[1] : null);
        }
        catch (Exception) { return 1; }
        finally
        {
            if (menu != null) Marshal.ReleaseComObject(menu);
            if (item != null) Marshal.ReleaseComObject(item);
        }
    }
}
