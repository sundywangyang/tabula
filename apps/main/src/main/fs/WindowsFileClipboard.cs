// Build once on Windows. The PowerShell fallback compiles this same source.
// Exchange only ASCII control lines and base64 UTF-16 paths over anonymous pipes.
using System;
using System.Collections.Specialized;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public static class TabulaFileClipboard
{
    const string Effect = "Preferred DropEffect";
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] static extern bool EmptyClipboard();
    [DllImport("user32.dll")] static extern bool CloseClipboard();
    [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);

    static void Read()
    {
        uint sequence = GetClipboardSequenceNumber();
        // Avoid initializing WinForms/OLE on startup or focus for a text/image clipboard.
        // FileDrop can also be converted from the two legacy filename formats.
        const uint CF_HDROP = 15;
        string[] paths = null;
        string mode = "copy";
        if (sequence == 0 || IsClipboardFormatAvailable(CF_HDROP) ||
            IsClipboardFormatAvailable(RegisterClipboardFormat("FileNameW")) ||
            IsClipboardFormatAvailable(RegisterClipboardFormat("FileName")))
            ReadFileDrop(ref paths, ref mode);
        if (sequence != GetClipboardSequenceNumber())
            throw new InvalidOperationException("剪贴板在读取时发生变化，请重试");
        Console.WriteLine(sequence);
        Console.WriteLine(mode);
        if (paths != null)
            foreach (string path in paths)
                Console.WriteLine(Convert.ToBase64String(Encoding.Unicode.GetBytes(path)));
    }

    static void ReadFileDrop(ref string[] paths, ref string mode)
    {
        IDataObject data = Clipboard.GetDataObject();
        if (data != null && data.GetDataPresent(DataFormats.FileDrop))
        {
            paths = data.GetData(DataFormats.FileDrop) as string[];
            object effect = data.GetData(Effect);
            MemoryStream stream = effect as MemoryStream;
            byte[] bytes = stream == null ? effect as byte[] : stream.ToArray();
            if (bytes != null && bytes.Length >= 4 && (BitConverter.ToUInt32(bytes, 0) & 2) != 0)
                mode = "cut";
        }
    }

    static void Write(bool cut)
    {
        var paths = new StringCollection();
        string line;
        while ((line = Console.ReadLine()) != null)
            paths.Add(Encoding.Unicode.GetString(Convert.FromBase64String(line)));
        var data = new DataObject();
        data.SetFileDropList(paths);
        using (var effect = new MemoryStream(BitConverter.GetBytes(cut ? 2 : 1)))
        {
            data.SetData(Effect, effect);
            Clipboard.SetDataObject(data, true, 10, 100);
        }
        Console.WriteLine(GetClipboardSequenceNumber());
    }

    static void Clear(uint expected)
    {
        if (!OpenClipboard(IntPtr.Zero)) throw new IOException("无法打开系统剪贴板");
        try
        {
            // Compare under the lock. A later copy must survive the previous move.
            bool matches = expected == GetClipboardSequenceNumber();
            if (matches && !EmptyClipboard()) throw new IOException("无法清空系统剪贴板");
            Console.WriteLine(matches ? "1" : "0");
        }
        finally { CloseClipboard(); }
    }

    [STAThread]
    public static int Main()
    {
        try
        {
            // Pipes are redirected by the parent. A windowless helper has no console
            // code page to change, and its normal protocol is entirely ASCII.
            Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
            Console.SetError(new StreamWriter(Console.OpenStandardError(), new UTF8Encoding(false)) { AutoFlush = true });
            switch (Console.ReadLine())
            {
                case "read": Read(); break;
                case "read-next":
                    do
                    {
                        Read();
                        Console.WriteLine(".");
                        Console.Out.Flush();
                    } while (Console.ReadLine() == "read-next");
                    break;
                case "copy": Write(false); break;
                case "cut": Write(true); break;
                case "clear": Clear(UInt32.Parse(Console.ReadLine())); break;
                default: throw new InvalidOperationException("Invalid clipboard operation");
            }
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
