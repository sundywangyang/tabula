# Tabula Windows 回收站打开和刷新性能复测

2026 年 12 月 28 日 · Windows x64 · Electron 33.4.11 · Tabula 0.1.0

[免安装版](../../release/trash-speed/win-unpacked/Tabula.exe) · [安装包](../../release/trash-speed-setup/Tabula-0.1.0-Setup.exe) · [逐轮数据](../../out/verification/trash-speed/comparison.csv) · [汇总数据](../../out/verification/trash-speed/comparison.json)

## 同场景对比

对照组是[已修复输出溢出的版本](./windows-trash-2026-12-28.md)。两版各启动 6 次，全程只读同一个 Windows 回收站。24 次读取各返回 5,835 项，顺序和内容摘要全部一致。时间采用各版中位数，内存采用各版全部轮次的最高采样值。

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 点击打开至列表绘制 | 7383.65 ms | 2734.45 ms | -63% |
| 点击刷新至新列表绘制 | 7058.00 ms | 2625.65 ms | -62.8% |
| 打开期间进程树独占工作集峰值 | 260.75 MiB | 238.09 MiB | -8.7% |
| 刷新期间进程树独占工作集峰值 | 281.00 MiB | 179.36 MiB | -36.2% |
| 全流程进程树独占工作集峰值 | 281.00 MiB | 238.09 MiB | -15.3% |
| 全流程进程树私有提交峰值 | 436.94 MiB | 391.23 MiB | -10.5% |
| 全流程进程树工作集合计峰值（含共享页） | 764.72 MiB | 728.48 MiB | -4.7% |
| 全流程主进程工作集峰值 | 279.72 MiB | 265.10 MiB | -5.2% |
| 读取子进程独占工作集峰值 | 66.50 MiB | 19.36 MiB | -70.9% |

六组中，新版每次打开和刷新都更快，进程树和主进程的峰值也都更低。打开和刷新时，主进程读取数据的耗时中位数分别从 7,249 ms、6,959 ms 降到 2,610.5 ms、2,540.5 ms。两版在同一轮复测中对照，后台负载、离屏渲染和额外校验会影响绝对时间。

## 逐轮明细

表中 b 是原版，a 是优化版。每组交换前后版本的运行顺序，保留全部正式结果。

| 运行顺序 | 原版打开 ms | 新版打开 ms | 原版刷新 ms | 新版刷新 ms | 原版全程峰值 MiB | 新版全程峰值 MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [b02](../../out/verification/trash-speed/b02/summary.json) → [a02](../../out/verification/trash-speed/a02/summary.json) | 9911.6 | 3203.6 | 8963.8 | 2613.7 | 274.19 | 238.09 |
| [a03](../../out/verification/trash-speed/a03/summary.json) → [b03](../../out/verification/trash-speed/b03/summary.json) | 7148 | 3211.4 | 7047.9 | 2626.5 | 276.41 | 193.04 |
| [b04](../../out/verification/trash-speed/b04/summary.json) → [a04](../../out/verification/trash-speed/a04/summary.json) | 6971.6 | 2621.2 | 7355.7 | 2624.8 | 274.61 | 184.56 |
| [a05](../../out/verification/trash-speed/a05/summary.json) → [b05](../../out/verification/trash-speed/b05/summary.json) | 7771.9 | 2616 | 7068.1 | 2833 | 281.00 | 200.50 |
| [b06](../../out/verification/trash-speed/b06/summary.json) → [a06](../../out/verification/trash-speed/a06/summary.json) | 7191.9 | 2785.4 | 6570.1 | 2501 | 271.22 | 187.19 |
| [a07](../../out/verification/trash-speed/a07/summary.json) → [b07](../../out/verification/trash-speed/b07/summary.json) | 7575.4 | 2683.5 | 6531.3 | 2735.1 | 272.26 | 194.53 |

## 耗时来源和改动

[旧版首轮诊断](../../out/verification/trash-speed/b01/summary.json)中，点击打开至绘制耗时 4,352 ms，其中读取占 4,271 ms。刷新耗时 4,168 ms，其中读取占 4,064 ms。耗时集中在启动 PowerShell、逐项读取 Shell 属性和序列化。诊断与正式采样分开，表格仅使用 b02–b07、a02–a07。

- [只读 Windows 辅助程序](../../apps/main/src/main/providers/trash/TrashReader.cs)在构建时编译，按次运行。通过 [Windows Shell 文件夹枚举](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ishellfolder-enumobjects)获取条目，用 [GetDetailsEx](https://learn.microsoft.com/en-us/windows/win32/api/shobjidl_core/nf-shobjidl_core-ishellfolder2-getdetailsex)读取名称、原目录、时间和大小。每 128 项输出一批，逐项释放 Shell 分配的标识，不读文件内容。
- [应用主进程](../../apps/main/src/main/providers/trash/windows.ts)每次打开和刷新都重新枚举。没有新增常驻进程或跨请求缓存。如果程序缺失、失败或中断，丢弃本次未完成结果，再从 PowerShell 读取完整列表。此时速度取决于 PowerShell。
- [回收站界面](../../apps/renderer/src/features/trash/TrashPane.tsx)使用静态图标和对应的读取或刷新提示，减少等待时的连续重绘。列表继续按可见范围渲染。计时一直持续到全部数据返回、状态栏总数和可见行更新。

## 复测方法及边界

1. 使用[同一隐藏窗口驱动](../../out/verification/trash-speed/measure.cjs)加载两版各自的已打包 app.asar 与随包资源。每轮使用独立配置，进入测试目录，等待 1 秒，点击回收站。按名称排序，滚到最后一项，再点击刷新。驱动禁止还原、删除和清空，不保存真实列表或截图。
2. 时间从渲染进程点击事件前开始，到检测到非空可见行、加载状态消失后的下一帧为止。校验每次仅请求一次列表、行数、滚动高度和末行可见性。全量校验的开销计入两版时间。系统文件缓存没有清空，后台负载可能变化。单次实测会有波动，前次修复报告中的单次读数未用于计算百分比。
3. [独立 Windows 采样程序](../../out/verification/trash-speed/measure.ps1)按本轮 Electron 根进程及其子孙进程汇总，包含读取器和控制台宿主。约每 85 ms 更新子进程列表，实际内存采样间隔中位数为 16 ms，最长为 165 ms。单阶段窗口从点击前 100 ms 到完成后 600 ms，全程窗口含排序和滚动。先汇总同一时刻的占用再取峰值，采样可能遗漏极短的尖峰。独占工作集不重复计入共享页，工作集合计会重复计算。隐藏窗口采用软件离屏渲染，与正常桌面显示的绝对占用可能不同。
4. 可用 [汇总脚本](../../out/verification/trash-speed/compare-results.cjs)复算全部正式结果。[逐字段核对](../../out/verification/trash-speed/equivalence.json)涵盖回收站路径、文件名、原目录、删除时间、大小和文件夹标志。两版没有缺失、重复或不同的字段。

## 功能与交付验证

- [模拟缺少读取器](../../out/verification/trash-speed/fallback.json)时，打开和刷新都通过 PowerShell 返回了 5,835 项。两次内容摘要均与正常读取一致。测试驱动重定向了子进程启动路径，未移动安装包文件。
- [20,037 项模拟列表](../../out/verification/trash-speed/fixture.json)通过失败重试、排序、末行可见、滚动后保留选择、刷新及空列表检查。[首屏](../../out/verification/trash-speed/preview-top.png) · [末屏](../../out/verification/trash-speed/preview-bottom.png)
- [定向测试](../../out/verification/trash-speed/focused.log)通过 44 项，7 项 macOS 专用测试跳过。新增测试覆盖主动刷新、原生读取为空、缺失、中断、损坏及两种方式都失败后的重试。
- [首次完整回归](../../out/verification/trash-speed/regression.log)与安装包构建并行。创建 501 个文件的搜索用例超过 5 秒，724 项通过、1 项超时、13 项条件跳过。保持原有并发数和 5 秒超时不变，[单独重跑完整套件](../../out/verification/trash-speed/regression-standalone.log)共 725 项通过、0 项失败、13 项条件跳过，其中该搜索用例用时 2.096 秒。跳过项涉及 macOS、外部解压程序、跨卷操作和系统剪贴板。
- 类型检查和构建通过。[安装包校验](../../out/verification/trash-speed/package-check.json)核对了 26 个应用文件、5 个归档组件、9,728 字节的读取器及安装包 SHA-512。安装包未签名，未在本机覆盖安装。
