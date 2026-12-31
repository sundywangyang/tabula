# Tabula

[简体中文](README.md) · English · [Install and run](#install-and-run) · [Report an issue](https://github.com/sundywangyang/tabula/issues) · [MIT](LICENSE)

Tabula is a desktop file manager built primarily for Windows. Browse folders side by side, preview a document, compare two directories, and copy only the changes you want. Save the layout as a workspace to come back to it later.

![Tabula in dark mode with a detailed folder listing on the left and a grid of documents on the right](docs/screenshots/split-view.png)

## Install and run

**Windows x64** — Download `Tabula-<version>-Setup.exe` and `SHA256SUMS.txt` from [GitHub Releases](https://github.com/sundywangyang/tabula/releases). Current previews are unsigned. Verify the SHA-256 digest with PowerShell’s `Get-FileHash`, run the installer, choose a folder and start Tabula from the Start menu.

**In-app updates** — Starting with `0.1.1-preview.1`, Windows builds check five seconds after the first window opens and every six hours thereafter. Previews follow the preview channel and stable builds follow stable releases. Choose when to download. You can hide progress and return to Settings → About to check, follow progress or restart to install after your file tasks finish. Development builds skip network checks.

**Upgrading the first preview** — Install the new build manually once if you have `v0.1.0-preview.1`. Its internal version is `0.1.0`, so it cannot discover previews.

You can disable automatic checks during setup or later in Settings → About. Manual checks remain available. See the [Privacy policy](docs/PRIVACY.md#english) and [Code signing policy](docs/CODE_SIGNING.md#english).

**From source** — Install Git, Node.js 22 (22.13 or newer in the 22.x series), pnpm 11 and Go 1.26 or newer. Builds and tests compile the archive decoder with Go. The packaged app runs without a Go installation.

```sh
git clone https://github.com/sundywangyang/tabula.git
cd tabula
pnpm install --frozen-lockfile
pnpm dev
```

For a local build without an installer, run `pnpm package:dir` and open `release/win-unpacked/Tabula.exe`. Keep the entire `win-unpacked` folder together when moving the app.

## Browse and organize

The screenshots show the Chinese interface. The menu names below include Chinese labels for the main tools.

| Task | How to do it |
| --- | --- |
| Work across folders | Open tabs or split a pane horizontally or vertically. Right-click a selection to copy or move it to another pane. Each pane keeps its navigation history, selection and scroll position. |
| Resume a project | Under Organize (整理工具), save a workspace (工作区) with its layout, tabs, history and selection. Reopen it in the current window or a new one. Tabula also saves sessions per window when you quit. |
| Find a folder again | Home shows pinned and recent files. Rename or reorder Quick Access entries and browse their folder trees. The address bar accepts relative paths, `~`, `%TEMP%`, history and Tab completion. |
| Explore a collection | Switch between Details, List, Columns, Gallery and Grid. Columns shows adjacent levels of a folder hierarchy. Gallery can play a slideshow of selected items. View and icon size preferences are saved per folder. |
| Group files across locations | Pin a tag or a rule such as PNG files modified in the last seven days in Smart Folders (智能文件夹). Removing a rule leaves the files in place. |
| Compare two directories | In Folder Comparison (目录比较), choose a direction and preview the changes. Select the files to add or replace. A one-way copy leaves files unique to the destination intact. |

![Light mode with a parent folder, a file list and the selected Markdown file rendered in the third column](docs/screenshots/columns-preview.png)

## File operations and recovery

- **Copy and move.** Use the native Windows file clipboard, select multiple items, move files across drives and merge folders with matching names. Dragging copies by default. To move files, use cut and paste or choose Move Here (移到这里) after copying.
- **Organize a batch.** Create a folder from the selected items. Preview batch renames using replacements, prefixes, suffixes, templates and numbering.
- **Manage transfers.** Open File Tasks (文件任务) in the status bar to pause, reorder or retry transfers. After a restart, verify the source and destination before resuming. Completed items are skipped and a partially transferred file starts again from the beginning.
- **Recover files.** Undo and redo core actions such as copy, move and rename during the current session. Filter the Windows Recycle Bin by name, original location or date. Restore items to their original folder or another directory. Permanent deletion requires separate confirmation and cannot be undone.
- **Review duplicates.** In More → File Tools (更多 → 文件工具), choose Find Duplicates, pick a preferred folder, and review which copies to keep before sending the others to the Recycle Bin.

## Search, preview and archives

**Search by name.** Use `Ctrl+F` to filter the current folder and `Ctrl+Shift+F` to search across folders. Search multiple roots, build an on-demand file name index and work directly with results. Re-run saved queries after restarting to refresh the results.

**Search file contents.** File Tools can scan text, code, Markdown, text-based PDFs and supported Office documents. You can monitor or cancel the scan. OCR is outside its scope.

**Quick preview.** Press Space to preview images, media, PDFs, Office documents, RTF, fonts, Markdown, code and archives. Large images open at a reduced size with zoom and pan controls. Automatic previews skip online-only files and files larger than 32 MiB. Manual preview limits and codec support vary by format.

| Archive | Supported operations |
| --- | --- |
| ZIP, TAR, TGZ (including `.tar.gz`) | Create, browse and extract with progress and cancellation |
| 7z | Browse and extract selected entries, including password-protected archives. Both archive size and selected output are limited to 256 MiB per operation |
| RAR | Browse and extract selected entries on Windows using `tar.exe`. If it fails on Unicode names, Tabula retries with the bundled rardecode decoder. This fallback limits the archive and the selected output to 256 MiB each. Encrypted archives require a separate tool |

**ZIP file names.** Preview and extraction honor the UTF-8 flag and validated Unicode Path fields. For unmarked names, Tabula tries UTF-8 followed by GB18030 (including GBK).

**Quick extraction.** On Windows, right-click a single archive and choose 快速解压到 to use commands from tools such as NanaZip and WPS. Available actions depend on the Chinese or English context submenus registered with Explorer. The selected application handles passwords, progress and conflicts. Built-in extraction remains available under 压缩/解压.

## System integration

- **Default folder handler.** The installed Windows app asks once on the first normal launch. Choose Set as default (设为默认) to open ordinary folders in a new Tabula tab on double-click. Choose Keep current (保持现状) or press `Esc` to leave the current handler in place. Enable or restore it later under Settings → Operations → Default folder handler (设置 → 操作 → 默认文件夹打开方式).
- This changes the default directory action for the current Windows account only. Drive roots, virtual folders, `Win+E`, file pickers and programs that launch Explorer directly keep their existing behavior. Uninstalling restores the previous value if this installation still owns the default. Updates keep your choice.
- On Windows, enable Open in Tabula (在 Tabula 中打开) under Settings → Operations (设置 → 操作) to add a File Explorer menu item. Alt-drag to a folder inside Tabula to create a shortcut.
- See drive capacity and eject removable drives in the sidebar. Open a terminal in the current folder from the More menu.
- Cloud & Network (云盘与网络) lists local sync folders and accepts network paths. File Tools includes SMB / NFS connections, link management, folder icons, default app settings and file activity history. NFS requires the system client.
- Choose light, dark or system appearance and customize the sidebar, thumbnail size, preview and information panes.

## Keyboard shortcuts

These are the default Windows bindings. Customize individual commands or review the Windows and Finder presets in Settings → Shortcuts (设置 → 快捷键).

| Action | Shortcut |
| --- | --- |
| New, close, reopen tab | `Ctrl+T`, `Ctrl+W`, `Ctrl+Shift+W` |
| Split horizontally, vertically | `Ctrl+\`, `Ctrl+Shift+\` |
| Edit the address bar, refresh | `Ctrl+L`, `F5` |
| Command palette, settings | `Ctrl+Shift+P`, `Ctrl+,` |
| New folder, rename, duplicate in place | `Ctrl+Shift+N`, `F2`, `Ctrl+D` |
| Copy, cut, paste | `Ctrl+C`, `Ctrl+X`, `Ctrl+V` |
| Undo, redo | `Ctrl+Z`, `Ctrl+Shift+Z` |
| Move to Recycle Bin, permanently delete | `Delete`, `Shift+Delete` |

The Windows preset maps `Alt+←`, `Alt+→` and `Alt+↑` to back, forward and parent folder. `Alt+P` toggles the preview pane. Changing `Ctrl+D` to move items to the Recycle Bin requires a separate opt-in.

## Development and builds

Run these commands from the repository root after [installing dependencies](#install-and-run). See [.nvmrc](.nvmrc) and [pnpm workspace settings](pnpm-workspace.yaml) for the development environment.

| Command | Purpose |
| --- | --- |
| `pnpm typecheck` | Check TypeScript types |
| `pnpm test` / `pnpm test:watch` | Run Vitest once or in watch mode |
| `pnpm build` / `pnpm start` | Build to `out/` or launch an existing build |
| `pnpm package:dir` | Generate an unpacked application under `release/` |
| `pnpm package` | Build an installer for the host platform. Windows uses NSIS x64 |

The [Windows build](electron.vite.config.ts) uses the .NET Framework compiler `csc.exe` to build helpers for the Recycle Bin, file clipboard, directory attributes, folder associations and archive menus. Some operations have fallbacks. Verified Recycle Bin restoration requires `TabulaTrash.exe`. Setting the default folder handler requires `TabulaFolders.exe`. Third-party extraction commands require `TabulaArchiveCommands.exe`.

Windows x64 is the primary development and test platform. The [packaging configuration](electron-builder.yml) also includes macOS and Linux targets. Installation, OS integration and shortcuts still need testing on those systems.

Tabula batches file attribute reads for large Windows folders and renders list items near the viewport. With the default keymap, press `Ctrl+Alt+P` to inspect startup timing, frame rate and memory. Closing the panel with `Esc` stops its frame rate and renderer heap sampling.

## Extensions

Open **Settings → Extensions** to manage tools and expand **Extensions** in the sidebar to use them. File statistics and recent files ship with Tabula. The store offers a largest-files list, an empty folder finder and a tab overview offline. Checking the store for updates contacts GitHub only on request. Uninstalling moves the extension folder to the trash.

Install a ZIP containing a manifest and a CommonJS entry at the root or under one top-level folder. Both compressed and extracted sizes must be at most 32 MB, with at most 1,024 entries. A higher semantic version replaces the entire extension directory after confirmation. Failed activation of an enabled update restores the previous version. Manually copied user extensions need a restart and explicit enablement. Layout access can be set to ask, allow for the session or always deny.

Start with the [file statistics example](extensions/sample-file-stats). Development builds scan `extensions/`. User extensions live under Electron’s `userData/extensions/` directory. Declare a name, semantic version, CommonJS entry point and an `onStartup` or `onCommand:panel-id` activation event in `package.json`. The host supplies the [extension API](packages/ext-api/src/index.ts) through `activate(context)` or `require("@tabula/ext-api")`. The [example](docs/extensions.md) covers `onFileSystem:file`, commands, shortcuts, settings, themes, custom views and preview providers.

**Only load trusted extensions.** Extensions run in a separate Node.js process with direct file system access. Using `context.tabs` or `context.panes` also requires `"permissions": ["layout"]` in the manifest and user approval for the session. Extensions can read the layout, manage tabs and split panes. Replacing the entire layout is unsupported.

## Feedback and contributions

[Search GitHub Issues](https://github.com/sundywangyang/tabula/issues) or [report a bug or request a feature](https://github.com/sundywangyang/tabula/issues/new/choose). Include your OS, Tabula version and reproduction steps. Remove personal paths from screenshots and logs.

[Contributing](CONTRIBUTING.md) · [Design notes in Chinese](docs/design.md) · [Roadmap in Chinese](docs/feature-roadmap.md)

## License

Tabula is available under the [MIT License](LICENSE). Third-party dependencies retain their own licenses.
