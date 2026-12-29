// Test-only entry point. The production program never accepts a directory argument.
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;

internal static class TrashFixture
{
    private static IEnumerable<TrashReader.Entry> Scan(DirectoryInfo dir, bool change)
    {
        foreach (var item in TrashReader.LocalEntries(new[] { dir }))
        {
            yield return item;
            if (change)
            {
                dir.LastWriteTimeUtc = dir.LastWriteTimeUtc.AddMinutes(-2);
                change = false;
            }
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            if (args.Length == 4 && args[0] == "restore-to")
            {
                var target = TrashReader.KeepBoth(args[3], args[2], Directory.Exists(args[1]));
                Console.WriteLine(TrashReader.MoveFixture(args[1], target));
                return 0;
            }
            if (args.Length == 3 && args[0] == "move-fixture")
            {
                Console.WriteLine(TrashReader.MoveFixture(args[1], args[2]));
                return 0;
            }
            TrashReader.WriteBatches(Scan(new DirectoryInfo(args[0]), args.Length > 1), Console.Out);
            return 0;
        }
        catch (Exception) { return 1; }
    }
}

// This entry point exists only in the fixture binary. Exercise the same Shell
// operation and move callback without opening the user's Recycle Bin.
internal static partial class TrashReader
{
    internal static string MoveFixture(string source, string target)
    {
        var parent = Path.GetDirectoryName(Path.GetFullPath(source));
        var folder = Path.GetDirectoryName(Path.GetFullPath(target));
        if ((folder != parent && folder != Path.Combine(parent, "新位置")) ||
            !Path.GetFileName(source).StartsWith("$R")) throw new InvalidDataException();
        return Move(ResolveItem(source), target);
    }
}
