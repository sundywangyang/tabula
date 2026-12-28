# Tabula P0 修复验收

2026-12-28 · Windows · 基于 `3403c33` 的工作区改动 · [原评审和清单](refactor-review-2026-12-28.md#p0--先保护用户文件)

**R01、R02、R03 共 9 条通过。** 修复前单独运行评审用例，3 条均失败。修复后 3 条都通过，R01 的桥接替身接入新的 `createFile`，保留原断言。默认回归新增 43 条，最终 **622 通过、0 失败、13 条件跳过**。专项测试包含在默认回归内，单独的评审用例、压力测试和 Electron 验收另计。

## 按清单逐项验收

| 项目 | 操作与实测结果 | 结论 |
| --- | --- | --- |
| R01.1 | 预检后分别创建同名文件、空目录、带子文件的目录。新建均返回 `EEXIST`。内容、目录树、文件标识、模式、大小、修改时间不变，未增加撤销项或成功记录。 | 通过 |
| R01.2 | 两个 Electron 窗口均从右键菜单新建 `race.txt`，在两个预检都返回不存在后同时放行。一个成功，另一个提示同名，磁盘上一个空文件，撤销和活动记录各一条。另在预检、独占打开阶段分别模拟权限错误，保留原错误信息。 | 通过 |
| R01.3 | 通过真实 IPC 跨窗口撤销、重做。显式写入后撤销恢复旧内容。重做遇到外部文件时停止，已编辑的文件和被替换的空文件均不会被撤销删除。 | 通过 |
| R02.1 | 挂起旧定位，依次切换 A→B、A→B→A，再放行。双窗口应用中的新选中行保持不变。状态测试另核对游标、文件类型、筛选词、焦点、隐藏项开关及同路径不同标签。 | 通过 |
| R02.2 | 分别模拟目标消失、拒绝访问、读取异常及关闭窗格。没有无效选择、没有删除请求、关闭的窗格没有重建。正常搜索定位和显示隐藏目标仍可用。 | 通过 |
| R02.3 | 普通删除、永久删除和右键删除分别做两轮。在确认框打开后把一项换成另一项，三个入口都提示重新选择，删除请求为零。保持原选择时，各发一次确认路径，回收站标志分别为真、假、真。 | 通过 |
| R03.1 | 分别测试原有目标、第一项解压后才出现的同名目标、空目标和空归档条目。禁止覆盖时全部保留原内容及文件标识，返回 `DESTINATION_EXISTS` 和完整冲突路径。 | 通过 |
| R03.2 | 冲突、模拟磁盘写满、中途取消及最后一项写完时取消，均以失败或取消结束。保留其他程序创建或改写的文件。展开常驻通知可逐项核对已写入路径，包括写到一半的文件，关闭后通知消失。压缩中取消也能结束。 | 通过 |
| R03.3 | 两个不同源目录的同名文件、ZIP 中完全同名的条目、解析后落到同一路径的条目均在写盘前报错。已有归档不变。嵌套目录、指定条目、显式覆盖、中文名、空文件和空目录往返通过。 | 通过 |

## 实现与回归入口

- **R01** 在[主进程文件队列](../../apps/main/src/main/fs/operations.ts#L236)中以 `wx` 独占创建，新建和显式替换各用一条 IPC。见 [IPC 到磁盘测试](../../apps/main/src/main/fs/__tests__/operations.integration.test.ts)、[preload 契约](../../apps/main/src/main/ipc/__tests__/preload-contract.test.ts)和[新建提示测试](../../apps/renderer/src/stores/__tests__/create-file.test.ts)。
- **R02** [定位流程](../../apps/renderer/src/stores/file-store.ts#L166)核对最新目录请求、窗格、标签与条目。[删除流程](../../apps/renderer/src/stores/file-store.ts#L130)对比确认时保存的路径、当前选择和目录列表。见[定位与删除测试](../../apps/renderer/src/stores/__tests__/selection-safety.test.ts)。
- **R03** [ZIP 处理](../../apps/main/src/main/providers/archive/zip-provider.ts#L488)在解压库将条目合并为对象前校验名字，禁止覆盖时以 [`wx` 写入](../../apps/main/src/main/providers/archive/zip-provider.ts#L92)。失败或取消后保留输出，防止回退时误删外部修改。[进度通知](../../apps/renderer/src/stores/file/archive-slice.ts#L143)列出实际创建或开始写入的条目。见 [ZIP 文件测试](../../apps/main/src/main/providers/archive/__tests__/zip-conflicts.test.ts)和[通知测试](../../apps/renderer/src/stores/__tests__/archive-state.test.ts)。

## 回归记录

| 检查 | 结果 |
| --- | --- |
| 首轮完整回归 | 退出 1。619 通过、1 失败、13 跳过。新建空文件后撤销偶发误报 `EBUSY`。 |
| 误判复查 | 1,550 轮比对中，按路径取设备号有 9 次返回 0。在其中 1,200 轮加入句柄复核，句柄读取没有差异。现在仅在普通文件设备号为 0 时重新打开核实，仍检查文件标识、大小、模式和时间。另增 2 条回归，覆盖设备号缺失及同名空文件替换。 |
| 修正后专项验证 | 10 个测试文件共 138 项通过。独立压力测试连续 1,000 轮并发新建、撤销、重做、再撤销均通过。 |
| `pnpm run typecheck` 与 `pnpm run build` | 均退出 0。构建仍有 `command-dispatcher.ts` 同时静态和动态导入的既有提示。 |
| 最终构建的 Electron 验收 | 隐藏双窗口、离屏截图各运行一轮，均退出 0，每轮 13 项检查通过。 |
| `pnpm run test --reporter=verbose` | 连续两轮退出 0。每轮 84 个文件中 82 个通过、2 个整文件跳过。共 635 项，622 通过、0 失败、13 跳过。两轮分别用时 33.73 秒、34.11 秒。 |
| `node scripts/test-reorder-tabs.mjs` | 退出 0。独立脚本中的修正版本 12 个场景通过，源码核对通过。 |

使用 Node 22.16.0、pnpm 11.0.9、Vitest 3.2.4、Electron 33.4.11。完整套件在 Windows 普通权限下运行，覆盖硬链接和目录联接。13 个条件跳过项与评审基线相同，包括 macOS 回收站 7 项、Windows 实际剪贴板 2 项、NanaZip 2 项、真实 RAR 样本 1 项及跨卷移动 1 项。

真实窗口使用隔离的用户配置与临时文件，通过构建后的主进程、preload 和渲染进程执行。用测试钩子延迟目录响应、指定解压目录和注入竞争写入。删除在 IPC 处记录路径和模式后拦截，未操作用户回收站或剪贴板。未做安装包或其他操作系统实机验收。

本机日志和截图保存在 Git 忽略的 `out/verification/refactor-3403c33/`。其中 `acceptance.log` 和 `after-fix.log` 对应原复现用例，`regression-initial.log` 、`regression.log` 和 `regression-repeat.log` 对应首轮及修正后的两轮完整回归，`create-stress.log` 记录压力测试。两轮窗口结果见 `electron-p0.json`、`offscreen-p0.json`。截图为 `new-conflict.png`、`delete-changed.png` 和 `zip-conflict.png`。清理 `out` 会移除这些本机证据，默认行为测试保留在源码目录。
