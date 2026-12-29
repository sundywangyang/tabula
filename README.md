# Tabula

简体中文 · [English](README.en.md) · [安装与启动](#安装与启动) · [反馈问题](https://github.com/sundywangyang/tabula/issues) · [MIT](LICENSE)

Tabula 是一款以 Windows 为主要平台的桌面文件管理器。你可以在同一窗口并排浏览多个目录，预览文件，比较两侧差异，选好要复制的内容，再把常用布局保存为工作区。

![Tabula 深色主题。左侧按详情查看项目目录，右侧以网格浏览编辑手册。](docs/screenshots/split-view.png)

## 安装与启动

**Windows x64**　从 [GitHub Releases](https://github.com/sundywangyang/tabula/releases) 下载 `Tabula-<版本号>-Setup.exe` 和 `SHA256SUMS.txt`。当前预览版未签名。用 PowerShell 的 `Get-FileHash` 核对 SHA-256 后，运行安装程序，选择安装目录，再从开始菜单启动 Tabula。

**应用内更新**　从 `0.1.1-preview.1` 起，Windows 版在首个窗口显示 5 秒后检查更新，运行期间每 6 小时检查一次。预览版跟随预览通道，正式版跟随正式通道。发现新版时选择「立即下载」，下载期间可切到后台。确认文件任务已完成后点击「立即重启并安装」。也可以随时从「设置 → 关于」检查、查看进度或重启安装。开发模式不联网检查。

**从首个预览版升级**　`v0.1.0-preview.1` 的应用内版本号为 `0.1.0`，无法发现预览通道。请先手动安装一次新版，此后即可在应用内升级。

安装时可取消勾选「自动检查更新」，安装后也可以在「设置 → 关于」关闭。关闭后仍可手动检查。详见[隐私政策](docs/PRIVACY.md)和[代码签名政策 / Code signing policy](docs/CODE_SIGNING.md)。

**从源码运行**　安装 Git、Node.js 22（22.13 或更高的 22.x 版本）、pnpm 11 和 Go 1.26 或更高版本。构建和测试会用 Go 编译解压组件，安装版用户无需安装 Go。

```sh
git clone https://github.com/sundywangyang/tabula.git
cd tabula
pnpm install --frozen-lockfile
pnpm dev
```

想先试用免安装版，可在仓库根目录执行 `pnpm package:dir`，然后打开 `release/win-unpacked/Tabula.exe`。移动程序时请保留整个 `win-unpacked` 目录。

## 浏览与整理

| 想做什么 | 从哪里开始 |
| --- | --- |
| 同时处理多个目录 | 打开多个标签，横向或纵向拆分窗格。右键选中的文件，可复制或移动到另一栏。各栏独立导航，返回目录时恢复选择与滚动位置。 |
| 下次接着工作 | 在侧栏「整理工具 → 工作区」保存布局、标签、历史和选择。可以切换当前窗口的工作区，也可以在新窗口打开。退出应用时会按窗口保存会话。 |
| 找回常用文件 | 首页显示收藏和最近使用的文件。侧栏「快速访问」支持重命名、拖动排序和目录树浏览。地址栏支持历史路径、相对路径、`~`、`%TEMP%` 和 Tab 补全。 |
| 浏览照片和素材 | 工具栏提供详情、列表、分栏、画廊和网格五种视图。分栏可逐级查看目录，画廊支持连续翻看和播放所选文件。按目录记住视图和图标尺寸。 |
| 汇总分散的文件 | 在「整理工具 → 智能文件夹」固定标签或最近修改条件，例如近 7 天修改过的 PNG。移除智能文件夹会保留原文件。 |
| 核对两份目录 | 在「整理工具 → 目录比较」选定方向，先比较并预演，再勾选要新增或覆盖的文件。单向复制会保留目标端独有的文件。 |

![浅色分栏视图。选中 Markdown 文件后，右侧直接显示正文。](docs/screenshots/columns-preview.png)

## 文件操作与恢复

- **复制与移动**　支持 Windows 原生文件剪贴板、多选、跨盘移动和同名文件夹合并。普通拖放默认复制。需要移动时可剪切后粘贴，或对已复制的项目使用「移到这里」。
- **批量整理**　可用所选项目新建文件夹，或按查找替换、前后缀、模板和编号批量重命名。执行前可查看新名称和冲突。
- **文件任务**　在状态栏查看复制、移动进度，暂停、调整排队顺序或重试。应用重启后可核对中断任务并继续。已完成的项目会跳过，传到一半的文件从头传输。
- **撤销与回收站**　复制、移动、重命名等操作支持在当前运行期间撤销和重做。Windows 回收站可按名称、原路径和日期筛选，还原到原位置或指定目录。永久删除需单独确认，无法撤销。
- **重复文件清理**　在「更多 → 文件工具 → 查找重复文件」中选择优先保留的目录，核对每组保留项，再确认将多余副本移入回收站。

## 搜索、预览与归档

**按名称搜索**　`Ctrl+F` 筛选当前目录，`Ctrl+Shift+F` 跨目录搜索。可指定多个根目录、按需建立文件名索引，并在结果标签中定位、复制、移动或打标签。重启后可以用保留的条件重新搜索。

**按内容搜索**　「更多 → 文件工具 → 全文内容搜索」可查找文本、代码、Markdown、文本型 PDF 和部分 Office 文档中的文字。扫描支持查看进度和取消，不包含 OCR。

**快速预览**　选中文件按空格，可查看图片、音视频、PDF、Office 文档、RTF、字体、代码和压缩包等。大图先显示缩放预览，支持查看原尺寸和拖动。自动预览会跳过仅在线和超过 32 MiB 的文件，手动预览仍受各格式大小和解码能力限制。

| 归档格式 | 可用操作 |
| --- | --- |
| ZIP、TAR、TGZ（含 `.tar.gz`） | 创建、查看内容和解压，支持进度与取消 |
| 7z | 浏览目录、选择成员解压，支持输入密码。压缩包和单次解压数据各限 256 MiB |
| RAR | 在 Windows 上通过系统 `tar.exe` 浏览和选择解压。系统工具无法处理中文等文件名时，会尝试内置的 rardecode 解码器，压缩包及单次解压内容各限 256 MiB。加密包需使用其他解压工具 |

## 系统集成

- **默认打开文件夹**　Windows 安装版首次正常启动时会询问一次。选择「设为默认」后，双击普通文件夹会在 Tabula 新标签页中打开。选择「保持现状」或按 `Esc` 会保留原设置。也可在「设置 → 操作 → 默认文件夹打开方式」启用或恢复。
- 此选项只更改当前账户的普通目录默认操作。盘符、虚拟目录、`Win+E`、系统文件选择框和直接调用资源管理器的程序仍按原方式工作。卸载时，如果默认操作仍属于本次安装，卸载程序会恢复原值。升级会保留选择。
- 在 Windows 的「设置 → 操作」中，可将「在 Tabula 中打开」加入资源管理器右键菜单。按住 `Alt` 在 Tabula 内拖到目录可创建快捷方式。
- 侧栏「此电脑」显示磁盘容量，可安全弹出可移动设备。工具栏「更多」可在当前目录打开终端。
- 「整理工具 → 云盘与网络」可访问本机同步目录和共享路径。「文件工具」提供 SMB / NFS 连接、链接管理、文件夹图标、默认应用设置和文件历史时间线。NFS 需要系统客户端。
- 支持浅色、深色及跟随系统的主题。可按使用习惯调整侧栏、缩略图尺寸、预览窗格和详细信息窗格。

## 常用快捷键

以下为 Windows 上的默认绑定。可在「设置 → 快捷键」逐项修改，或预览并应用 Windows / Finder 预设。

| 操作 | 快捷键 |
| --- | --- |
| 新建、关闭、恢复最近关闭的标签 | `Ctrl+T`、`Ctrl+W`、`Ctrl+Shift+W` |
| 横向、纵向拆分窗格 | `Ctrl+\`、`Ctrl+Shift+\` |
| 编辑地址栏、刷新目录 | `Ctrl+L`、`F5` |
| 命令面板、设置 | `Ctrl+Shift+P`、`Ctrl+,` |
| 新建文件夹、重命名、在同一目录制作副本 | `Ctrl+Shift+N`、`F2`、`Ctrl+D` |
| 复制、剪切、粘贴 | `Ctrl+C`、`Ctrl+X`、`Ctrl+V` |
| 撤销、重做 | `Ctrl+Z`、`Ctrl+Shift+Z` |
| 移入回收站、永久删除 | `Delete`、`Shift+Delete` |

Windows 预设可用 `Alt+←`、`Alt+→`、`Alt+↑` 后退、前进或返回上级，用 `Alt+P` 切换预览窗格。只有另行勾选后，`Ctrl+D` 才会改为移入回收站。

## 开发与构建

按[安装与启动](#安装与启动)准备依赖后，在仓库根目录运行以下命令。版本配置见 [.nvmrc](.nvmrc) 和 [pnpm 工作区](pnpm-workspace.yaml)。

| 命令 | 用途 |
| --- | --- |
| `pnpm typecheck` | 检查 TypeScript 类型 |
| `pnpm test` / `pnpm test:watch` | 运行 Vitest 回归测试或监听文件变更 |
| `pnpm build` / `pnpm start` | 将生产构建写入 `out/`，或启动已构建的应用 |
| `pnpm package:dir` | 在 `release/` 下生成可直接运行的应用目录 |
| `pnpm package` | 构建当前平台的安装包，Windows 目标为 x64 NSIS |

[构建配置](electron.vite.config.ts)在 Windows 上调用 .NET Framework 的 `csc.exe` 编译回收站、剪贴板、目录属性和文件夹关联辅助程序。缺少编译器时部分功能会回退，完整的回收站还原校验依赖 `TabulaTrash.exe`，默认文件夹打开方式依赖 `TabulaFolders.exe`。

主要开发和验证平台为 Windows x64。[打包配置](electron-builder.yml)也包含 macOS 和 Linux 目标，这两个平台的安装、系统集成和快捷键仍需实机验证。

Windows 大目录按需批量读取文件属性，列表只渲染可见区域附近的项目。默认按 `Ctrl+Alt+P` 可查看启动耗时、帧率和内存。按 `Esc` 关闭后，面板停止采集帧率和渲染进程堆内存。

## 扩展开发

从[文件统计示例](extensions/sample-file-stats)开始。开发模式会扫描 `extensions/`，用户扩展放在 Electron 的 `userData/extensions/` 目录下。扩展用 `package.json` 声明名称、CommonJS 入口和 `onStartup` 激活事件，通过 `activate(context)` 获取[扩展 API](packages/ext-api/src/index.ts)。

扩展在独立 Node.js 子进程中运行，可以直接访问文件系统。**仅加载可信扩展。** 使用 `context.tabs` 和 `context.panes` 还需在清单中声明 `"permissions": ["layout"]`，并获得本次运行的授权。可以读取布局、操作标签和拆分窗格，暂不支持整体覆盖布局。

## 反馈与贡献

可在 [GitHub Issues](https://github.com/sundywangyang/tabula/issues) 搜索已有讨论，或[报告问题和建议功能](https://github.com/sundywangyang/tabula/issues/new/choose)。请附上系统、版本和复现步骤，截图中请隐去私人路径。

[贡献指南](CONTRIBUTING.md) · [产品与技术设计](docs/design.md) · [项目路线图](docs/feature-roadmap.md)

## 许可

Tabula 采用 [MIT 许可证](LICENSE)。第三方依赖遵循各自的许可条款。
