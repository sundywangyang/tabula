# Tabula 与 Windows 文件资源管理器、macOS Finder 的日常操作对照

2026-12-29 · Windows x64 · 基线提交 `939ec02`

本轮覆盖浏览、选取、定位、整理、文件剪贴板和系统快捷方式。保留原有标签、多窗格、搜索、压缩包和回收站功能。上一轮的验收记录见 [P1 / P2 报告](tabula-p1-p2-2026-12-28.md)。

## 使用入口

- 工具栏可在详情、列表、分栏、画廊和网格之间切换。窄窗格用「更多 → 视图」，这里也能单独启用预览或详细信息窗格。
- 打开「设置 → 快捷键」，选择 Windows 预设或 Finder 预设。先滚动检查替换清单，再点「确认应用」。取消会保留原配置。已有用户不会被自动切换。[预设实拍](../../out/verification/native-parity/links-preset-full.png)
- 默认保留 Tabula 的 Ctrl+D 制作副本行为。Windows 预设可单独选择将它改为移到回收站，仍会确认。Shift+Delete 继续使用独立的永久删除确认。
- 在 Windows 上选 Finder 预设时，用 Ctrl 和 Alt 对应 Command 和 Option。用所选项目新建文件夹可按 Ctrl+Alt+Shift+N，加入快速访问可按 Ctrl+Alt+Shift+T。

## 功能和验收结果

表格中的按键对应所选预设。Windows 行为参照 [Microsoft 文件资源管理器快捷键](https://support.microsoft.com/en-us/accessibility/windows/keyboard-shortcuts-in-windows)。Finder 的对应操作参照 [Apple 快捷键](https://support.apple.com/en-us/102650) 和 [Finder 视图说明](https://support.apple.com/guide/mac-help/mchldaafb302/mac)。

| 场景 | Windows / Finder 对照 | Tabula 的实现与检查 |
| --- | --- | --- |
| 查看目录 | Windows 用 Ctrl+Shift+数字切换视图。Finder 用 Cmd+1 至 4 | Windows 预设 1 至 4 对应四档图标尺寸，5 列表，6 详情。Finder 对应网格、详情、分栏和画廊。按目录恢复视图和图标尺寸。[视图测试](../../apps/renderer/src/stores/__tests__/native-views.test.ts) |
| 沿目录层级浏览 | Finder 分栏 | 左栏显示上级内容，中栏操作当前目录，右栏随选择显示子目录或文件预览。验证点击子栏能进入并定位文件，返回上级后选择有效。快速切换时取消旧的邻栏读取。[分栏实拍](../../out/verification/native-parity/native-columns-full.png) |
| 连续预览 | Finder 画廊、Cmd+Y 快速查看、Option+Cmd+Y 幻灯片 | 画廊使用横向虚拟缩略图条和大预览。左右切换，播放每 3 秒推进一次，Esc 停止。多选可限制播放范围，播放过程不改变选中的文件。自动预览跳过仅在线文件和大于 32 MiB 的文件。[画廊实拍](../../out/verification/native-parity/native-gallery-full.png) |
| 检查选中项目 | Windows Alt+P / Alt+Shift+P 分别切换预览和详细信息。Finder Cmd+I 显示属性 | 同一窗格的预览与详细信息互斥。单选可看位置、类型、大小、时间、可用属性和标签。多选统计文件数、文件夹数与文件字节数，不递归扫描子目录。[详细信息实拍](../../out/verification/native-parity/native-inspector-full.png) |
| 键盘选择与框选 | Windows Ctrl+方向键移动焦点，Ctrl+空格增减单项 | 网格左右逐项、上下逐行，Shift 范围可扩可缩，Home / End 滚动到对应项目。实测详情、列表、分栏和网格均可拖框，松开能保留多选。[框选实拍](../../out/verification/native-parity/gestures-rubber-full.png) |
| 调整查看密度 | Windows Ctrl+滚轮和 Ctrl+加号 | Ctrl+滚轮把图标调整到 40 至 160 像素。详情视图中 Ctrl+数字键盘加号调整大小、修改时间和类型列，名称列使用剩余空间。可双击一条分隔线单独调整。[测试记录](../../out/verification/native-parity/native.json) |
| 地址和搜索 | Windows Alt+D、F4、Backspace、Ctrl+E、F6。Finder Shift+Cmd+G | 支持历史路径、相对路径、引号、`~`、`..`、`%USERPROFILE%` 和 `%TEMP%`。Tab 补全，多候选可上下选择、右方向键继续补全、回车打开。实测 F6 循环路径栏、侧栏、工具栏和文件区。UNC 共享根和 POSIX 根有边界测试。[路径栏实拍](../../out/verification/native-parity/native-paths-full.png) |
| 常用位置和界面 | Finder Shift+Cmd+D/H/O、Option+Cmd+L、Option+Cmd+P/S、Cmd+/ | 映射桌面、个人目录、文档、下载、路径栏、侧栏和状态栏。窗口测试用独立目录模拟系统常用位置。[导航验证](../../out/verification/native-parity/organize.json) |
| 整理所选文件 | Finder 支持[用所选项目新建文件夹](https://support.apple.com/en-gu/guide/mac-help/mh26885/mac) | 在「新建」或右键「编辑」中整理同目录选择，Mac 预设 Control+Cmd+N。一次撤销恢复全部原位置，一次重做重新整理。拒绝无效名、目标重名、失效项目、不同父目录和链接。第二项移动失败时回滚首项。撤销前检查组内变更及原位置冲突。[整理实拍](../../out/verification/native-parity/organize-group-full.png) · [文件系统集成测试](../../apps/main/src/main/fs/__tests__/operations.integration.test.ts) |
| 制作副本和移动 | Finder Cmd+D、Option+Cmd+V | 可对多个同级项目制作带编号的副本并一并撤销。「移到这里」可显式移动已复制的文件，普通粘贴仍按原来的复制或剪切语义执行。读取剪贴板期间目标目录变化会停止移动。[移动和撤销](../../out/verification/native-parity/organize.json) |
| 文件剪贴板 | Windows 文件拖放格式，macOS [NSPasteboard 文件 URL](https://developer.apple.com/documentation/appkit/nspasteboard) | 增加 macOS 文件 URL 读写，仅在主动粘贴时读取。外部文件默认按复制处理。仅对本应用标记且序列号、路径仍一致的内容保留剪切语义。[注入适配器测试](../../apps/main/src/main/fs/__tests__/mac-file-clipboard.test.ts) · [模拟 macOS 交互](../../out/verification/native-parity/mac.json) |
| 快捷方式与替身 | Windows Alt 拖动创建快捷方式，Mac [Option+Command 拖动制作替身](https://support.apple.com/guide/mac-help/create-and-remove-aliases-on-mac-mchlp1046/mac) | 在 Tabula 内拖到目录或使用右键入口。Windows 用 [Electron Shell](https://www.electronjs.org/docs/latest/api/shell) 写入 .lnk，实际读回目标，验证同名编号、撤销和重做。Mac 调用 [NSURL 书签接口](https://developer.apple.com/library/archive/documentation/Cocoa/Conceptual/LowLevelFileMgmt/Articles/FileManagementNSURL.html) 制作替身。原有符号链接独立保留。常规拖动沿用复制行为。[菜单实拍](../../out/verification/native-parity/links-context-full.png) · [Windows Shell 回读](../../out/verification/native-parity/links.json) |

## 测试范围和差异

- 当前测试机为 Windows x64。Finder 快捷键使用模拟平台和 Command、Option 键事件。模拟剪贴板输入后，在独立测试目录执行真实复制、移动、撤销和重做。文件快捷方式用 Windows Shell 实测，组合键拖放另有事件测试。未在 macOS 上运行 AppKit、Finder 替身、系统按键冲突或真实跨应用粘贴。
- 这轮只覆盖表中列出的操作。分栏按上级、当前、所选子级显示，画廊复用 Tabula 的预览器。在线文件不会自动下载。详细信息窗格提供本地元数据，不接入云端协作动态。常规拖放保留源文件，显式移动用「移到这里」或剪切粘贴。
- 首轮检查发现网络共享根路径缺少末尾分隔符，已修复。首次全量回归的一项源码约束检查要求显式绑定框选事件。恢复四种视图的独立绑定后，补做实际拖框并重新执行整套测试。
- 类型检查和[生产构建](../../out/verification/native-parity/release-build.log)通过。[全量 Vitest](../../out/verification/native-parity/regression-windows.log)共 112 个测试文件，110 个通过、2 个跳过。889 项通过、0 项失败、12 项跳过，耗时 76.24 秒。跳过 macOS 回收站 7 项、Windows 真实系统剪贴板 2 项、NanaZip 2 项、跨卷移动 1 项。包含 RAR 真实样本解压。
- [12 组隐藏窗口测试](../../out/verification/native-parity/electron-final.log)合计 138 项断言通过。基础功能 60 项，新增的浏览 25 项、整理 17 项、快捷方式与预设 9 项、模拟 macOS 13 项、框选与焦点 14 项。全部退出码为 0。使用独立测试配置，未清空真实回收站、修改用户剪贴板或弹出物理设备。
- 从 Windows 免安装版加载打包的 `app.asar`、预加载脚本和扩展宿主，重复运行[新增 5 组 78 项检查](../../out/verification/native-parity/electron-packaged.log)，全部通过。重复验证单列，不计入前述 138 项。

## Windows x64 交付

[免安装版 Tabula.exe](../../release/native-parity/win-unpacked/Tabula.exe) 与 [Tabula-0.1.0-Setup.exe](../../release/native-parity-setup/Tabula-0.1.0-Setup.exe) 均未签名。仅生成和检查本地文件，未安装或发布。免安装版需保留同目录的资源和依赖。

[资源比对](../../out/verification/native-parity/package-check.json)覆盖 32 个应用资源、回收站辅助程序和 5 个 7-Zip 相关文件。[安装包解包检查](../../out/verification/native-parity/installer-content.json)核对了 6 个关键文件，与免安装版逐字节相同。安装包 SHA-256 为 `b9ee564ea289f4954caa73fa4e454250010161f719e98ea3ea663e6143059199`。报告链接中的 `out` 和 `release` 是本机构建产物。
