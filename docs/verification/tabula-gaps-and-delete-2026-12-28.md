# Tabula 日常功能复查与验收清单

2026-12-28 · Windows x64 · 基线 `5221802` 和本轮永久删除改动

建议先核对回收站操作的最终结果，再补齐跨视图操作和 Windows 快捷键。对已有用户保留自定义快捷键和工作区。以下编号独立于[上轮 17 项清单](daily-file-manager-gaps-2026-12-28.md)。

## 证据范围

- **实测**使用本轮 Windows 打包资源、隐藏的 Electron 窗口和独立配置，通过键盘事件及按钮在临时目录复查。[快捷键和页面记录](../../out/verification/permanent-delete/audit-final.json)中的 PASS 表示检查脚本执行完毕，具体能力按每项观测判断。
- **代码核查**记录入口或处理流程的缺口。**待实机验证**表示已有实现，未在真实设备或用户数据上运行。没有把这些项目计作功能缺失。
- Windows 对照采用 [Microsoft 的资源管理器快捷键说明](https://support.microsoft.com/en-us/accessibility/windows/keyboard-shortcuts-in-windows)。Tabula 可以保留自定义键位，下一轮适合提供可选的 Windows 预设并显示冲突。

## P0 · 操作结果必须可信

**复测更新**　01 和 02 均已修复并通过验收。下表保留发现问题时的状态和原始验收条件，详见[回收站 P0 逐项验收记录](trash-p0-2026-12-28.md)。

| 编号 | 现状与证据 | 验收条件 |
| --- | --- | --- |
| 01 | **清空回收站可能误报成功**。代码核查发现 [Windows 提供程序](../../apps/main/src/main/providers/trash/windows.ts)对逐盘清理错误使用 `SilentlyContinue`，而[界面状态](../../apps/renderer/src/stores/file/trash-slice.ts)在返回成功后直接置空。未执行真实清空。 | 用两个模拟磁盘让一个失败，保留失败盘的条目、显示盘符和原因，重新枚举确认后才能显示“已清空”。全部失败时不可报告成功。 |
| 02 | **恢复请求和实际恢复结果缺少核对**。本轮已修正路径传递和多选。当前 [Windows 恢复流程](../../apps/main/src/main/providers/trash/windows.ts)仍根据 Shell 调用返回值判断成功，未核实原路径、恢复后的实际位置和同名冲突结果。 | 在隔离环境覆盖原路径被占用、父目录不存在、取消、拒绝访问和正常恢复。不得覆盖已有文件或虚报成功。逐项显示最终路径，失败项可重试。 |

## P1 · 高频操作

**复测更新**　03 至 09 已实现并按原条件验证。Windows 预设需在设置中主动启用。参见 [P1、P2 逐项验收记录](tabula-p1-p2-2026-12-28.md)。

| 编号 | 现状与证据 | 验收条件 |
| --- | --- | --- |
| 03 | **搜索结果不能直接管理文件**。实测[结果标签](../../out/verification/permanent-delete/audit-final-result-tab-full.png)勾选 1 项后按 Shift+Delete 没有弹框。已有复制、打标签和定位，当前可点“定位”后在原目录操作。[结果页](../../apps/renderer/src/features/library/LibraryPage.tsx)与普通目录分开管理选择。 | 跨两个目录勾选同名文件，支持剪切、移动、移入回收站和永久删除。确认时区分完整路径，跳过已经变化的对象，不影响此前目录的选中项。 |
| 04 | **返回、前进、上级目录的按键冲突**。实测分屏按 Alt+←，两栏从 493 / 493 px 变成 473 / 512 px。Alt+→ 调回，Alt+↑ 未返回上级。[当前绑定](../../apps/main/src/main/keymap/command-catalog.ts#L354)分配给窗格尺寸调整。 | Windows 预设下三组按键只导航当前栏，分屏比例不变。操作后焦点和滚动位置可恢复，地址栏编辑时不触发文件导航。 |
| 05 | **属性、搜索和预览缺少 Windows 入口**。实测 Alt+Enter、F3、Alt+P 分别没有显示属性、查找框、预览窗格。右键属性、Ctrl+F 与空格快速预览已经可用。 | Alt+Enter 打开当前项属性，F3 定位搜索框，Alt+P 切换跟随选择的预览窗格。空格快速预览单独保留。 |
| 06 | **部分系统快捷键执行不同操作**。实测 [Ctrl+N](../../out/verification/permanent-delete/audit-final-new-full.png) 打开新建文件夹。代码核查发现 Ctrl+D 是同目录复制，Ctrl+Shift+Z 是重做。[命令注册表](../../apps/main/src/main/keymap/command-catalog.ts#L93) | Windows 预设下 Ctrl+N 新建窗口，Ctrl+Shift+N 新建文件夹，Ctrl+Y 可重做。Ctrl+D 若切换为移到回收站，须展示与原复制功能的冲突、保留确认，不静默改变已有用户习惯。 |
| 07 | **回收站按名称和原路径筛选、还原到指定目录**。实测在回收站按 Ctrl+F 没有搜索框。[现有视图](../../apps/renderer/src/features/trash/TrashPane.tsx)可排序、恢复、删除和清空，缺少还原位置选择。 | 以名称、原路径、删除日期缩小范围，Ctrl+A 只选筛选结果。还原到新位置时可处理同名冲突，取消不改变原条目。 |
| 08 | **快速访问缺少手动排序**。[收藏状态](../../apps/renderer/src/stores/favorites-store.ts#L151)已实现重排，[侧栏](../../apps/renderer/src/components/Sidebar.tsx)没有调用入口。拖文件到目录现在会复制文件。 | 可拖动收藏项重排，也可用键盘上移、下移。重启保持顺序，排序不移动或复制磁盘文件。 |
| 09 | **传输中断后不能跨进程继续**。[传输任务](../../apps/main/src/main/fs/transfer-jobs.ts)用内存队列管理任务，[传输面板](../../apps/renderer/src/components/TransferPanel.tsx)支持运行中暂停和继续、失败后整批重试。 | 重启后列出未完成任务，先核对源和目标，再允许跳过已完成项、重试失败项或取消。目标文件有外部变更时不得直接覆盖。 |

## P2 · 按工作需要补齐

**复测更新**　10 至 14 已实现并按原条件验证。13 使用模拟设备，未实际弹出物理盘。下表保留原始缺口，详见 [复测方法和限制](tabula-p1-p2-2026-12-28.md)。

| 编号 | 代码核查发现 | 验收条件 |
| --- | --- | --- |
| 10 | **保存搜索和保存结果标签是两件事**。可以保存搜索条件，结果标签的快照由[当前渲染进程保存](../../apps/renderer/src/features/library/library.ts#L37)。[旧会话结果页](../../apps/renderer/src/features/library/LibraryPage.tsx#L159)会要求重新搜索。 | 重启时恢复搜索范围和条件，显示上次查询时间，并能一键重跑。离线目录明确提示，不能把旧结果当成实时结果。 |
| 11 | **目录比较暂缺逐项挑选**。[比较窗口](../../apps/renderer/src/features/organizer/CompareFolders.tsx#L64)提供排除、方向选择及待复制预览，执行时按单向规则处理。 | 比较后可逐项勾选，显示预计字节数并重新核对版本。未勾选的目标不变，保留原有单向复制。 |
| 12 | **RAR 缺少应用内列表和按项解压**。[RAR 提供程序](../../apps/main/src/main/providers/archive/rar-provider.ts#L39)保留整包解压途径，未实现成员列表。 | 能列出嵌套目录并选取部分文件解压。缺少解压工具、遇到密码或损坏文件时说明原因，取消后不留半成品。 |
| 13 | **移动设备缺少安全弹出入口**。[磁盘列表](../../apps/renderer/src/components/Sidebar.tsx)识别可移动盘，但没有弹出操作。 | 仅可移除设备显示“弹出”。设备忙时保留盘符和原因，成功后刷新列表并处理引用该盘的标签。 |
| 14 | **标签和窗格的自动化接口不完整**。用户在界面上能分屏和切换标签，但[部分主进程接口](../../apps/main/src/main/ipc/index.ts#L389)仍只返回空值或空列表。 | 从获授权的扩展打开、移动和关闭一个测试标签，读取布局后与界面核对。未实现的接口明确报告不支持，避免调用方误判成功。 |

## 已具备能力与验证边界

- [Windows 文件剪贴板](../../apps/main/src/main/fs/windows-file-clipboard.ts)和[逐窗口布局恢复](../../apps/main/src/main/index.ts#L112)已有实现。README 中的早期状态描述不能直接用作缺口清单。
- 已有[文件夹合并和操作回报](daily-p0-acceptance-2026-12-28.md)、[多目录搜索和预览](daily-p1-acceptance-2026-12-28.md)、[智能文件夹、工作区、比较和重复文件清理](daily-p2-acceptance-2026-12-28.md)。本次按具体操作检查，未重新验收所有历史条目。
- 真实 Windows 剪贴板互通、跨卷移动、NanaZip、真实 RAR 样本及 macOS 废纸篓留待相应环境复测。批量恢复检查使用两个模拟条目，拦截系统恢复调用。没有清空、删除或恢复用户回收站的项目。

## 本轮删除和回收站验证

### Windows 文件夹

- 默认 **Delete** 移到回收站，**Shift+Delete** 永久删除。两项都可从右键和工具栏「更多操作」进入。菜单读取当前绑定，保留用户改键及解绑。永久删除不能用撤销恢复。
- [旧版实测](../../out/verification/permanent-delete/before.json)已经能触发删除确认，但只显示数量，Esc 未关闭弹框。新版[确认框](../../out/verification/permanent-delete/after-confirm-full.png)默认聚焦取消，提示将跳过回收站。多选显示前三个名称和总数。输入框、弹窗和按键自动重复不会触发第二次删除。
- [打包版实测](../../out/verification/permanent-delete/after.json)在全新的临时目录按键，先确认 Escape 后样本仍在，再执行单文件和「文件 + 非空目录」两批删除。主进程仅允许本轮新建的指定样本进入真实删除流程，检查传入的 `useTrash` 为 `false`，核对磁盘和列表。普通 Delete 验证到确认后取消，回收站使用模拟列表。

### 回收站

- [排序问题复现](../../out/verification/permanent-delete/range-before.json)中原始顺序为 1、4、3、2、5。按名称排序后从 2 选到 4，旧版选成了 1、2、4。[修正后](../../out/verification/permanent-delete/range-after.json)选择 2、3、4，核对三项具体名称后取消。回收站内 Delete、Shift+Delete 与右键永久删除都需确认。
- 模拟回收站中选择 2 项，[原来](../../out/verification/permanent-delete/audit.json)右键恢复只发出 1 次调用。[新版](../../out/verification/permanent-delete/audit-final.json)发出 2 次，且恢复与永久删除分别标注选中数量。
- PowerShell 只对恢复脚本进行语法分析，另用虚构路径做回显。[原脚本](../../out/verification/permanent-delete/restore-syntax.json)产生 3 个解析错误，[修正后](../../out/verification/permanent-delete/restore-fixed.json)为 0。中文、空格、单引号和美元符原样传递。真实系统还原仍需按 02 验证。

### 构建与回归

- 打包基于 `5221802` 及本轮删除相关改动。另有并行的首页、标签栏、面包屑和工具栏界面调整，独立副本未纳入这些变化，未回退原工作区。
- 类型检查、生产构建通过。[定向测试](../../out/verification/permanent-delete/focused.log) 149 项通过。曾在与构建并行时有一项搜索用例超过 5 秒，[首次日志](../../out/verification/permanent-delete/focused-during-build.log)保留。独立复测未更改超时限制。
- [完整回归](../../out/verification/permanent-delete/regression.log) 771 项通过、0 项失败、13 项按环境条件跳过。103 个测试文件通过，2 个跳过。定向用例包含在完整回归中，数量不累加。
- [免安装程序](../../release/permanent-delete/win-unpacked/Tabula.exe)与 [Windows 安装包](../../release/permanent-delete-setup/Tabula-0.1.0-Setup.exe)已通过[安装包内容比对](../../out/verification/permanent-delete/installer-content.json)和[构建校验](../../out/verification/permanent-delete/package-check.json)。打包所用副本中的 `seven-worker.cjs` 与工作区仅换行符不同，包内文件与打包副本逐字节一致。安装包未签名，未执行安装。构建产物和日志保存在本机的 `release` 和 `out` 目录。
