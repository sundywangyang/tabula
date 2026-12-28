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

    private static int Main(string[] args)
    {
        try
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            TrashReader.WriteBatches(Scan(new DirectoryInfo(args[0]), args.Length > 1), Console.Out);
            return 0;
        }
        catch (Exception) { return 1; }
    }
}
