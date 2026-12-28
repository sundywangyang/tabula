# Tabula Windows 回收站打开与刷新一秒目标复测

2026 年 12 月 28 日 · Windows x64 · Electron 33.4.11 · Tabula 0.1.0

[免安装版](../../release/trash-fast/win-unpacked/Tabula.exe) · [安装包](../../release/trash-fast-setup/Tabula-0.1.0-Setup.exe) · [逐轮数据](../../out/verification/trash-fast/comparison.csv) · [汇总数据](../../out/verification/trash-fast/comparison.json)

## 结果与限制

按上一轮同一离屏测试，5,836 项真实数据的 6 次打开、6 次刷新全部在 1 秒以内。每次打开和刷新都从系统重新读取，12 次新旧配对均提速。新版 6 轮的全程独占工作集峰值均低于旧版，全程最高值下降 9.37 MiB。

分阶段看，原测试的刷新独占工作集峰值高出 5.36 MiB，刷新私有提交峰值高出 14.53 MiB，全程私有提交峰值也高出 1.33 MiB。**按原测试的打开、刷新和全流程所有内存指标都不升高的严格标准，这一项未全部通过。** 独立的普通隐藏窗口中，两阶段的各项进程树内存峰值都下降。不同测试模式不混合计算，也不把更快的读取耗时当作界面已完成绘制。

## 同场景对比

对照组是[上一轮 Windows Shell 读取版](./windows-trash-speed-2026-12-28.md)。两版各启动 6 次，全程只读同一个 Windows 回收站。24 次读取各返回 5,836 项。每次均核对本版本独立验证的内容摘要。两版唯一的字段变化是删除时间的时区修正，验证方式见下文。时间采用从点击到完成绘制的中位数，内存采用各版全部轮次的最高采样值。

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 点击打开至列表绘制 | 1367.50 ms | 454.05 ms | -66.8% |
| 点击刷新至新列表绘制 | 1184.70 ms | 318.00 ms | -73.2% |
| 打开期间进程树独占工作集峰值 | 195.49 MiB | 180.68 MiB | -7.6% |
| 刷新期间进程树独占工作集峰值 | 180.77 MiB | 186.13 MiB | 3% |
| 全流程进程树独占工作集峰值 | 195.49 MiB | 186.13 MiB | -4.8% |
| 打开期间进程树私有提交峰值 | 323.51 MiB | 306.63 MiB | -5.2% |
| 刷新期间进程树私有提交峰值 | 310.31 MiB | 324.84 MiB | 4.7% |
| 全流程进程树私有提交峰值 | 323.51 MiB | 324.84 MiB | 0.4% |
| 打开期间进程树工作集合计峰值（含共享页） | 643.69 MiB | 628.05 MiB | -2.4% |
| 刷新期间进程树工作集合计峰值（含共享页） | 633.18 MiB | 636.25 MiB | 0.5% |
| 全流程进程树工作集合计峰值（含共享页） | 643.69 MiB | 636.25 MiB | -1.2% |
| 全流程主进程工作集峰值 | 258.47 MiB | 234.69 MiB | -9.2% |
| 读取子进程独占工作集峰值 | 19.41 MiB | 13.95 MiB | -28.1% |

打开有 6 / 6 次低于 1 秒，最快 418.1 ms，最慢 535.8 ms。刷新有 6 / 6 次低于 1 秒，最快 281.9 ms，最慢 349 ms。低于 1 秒的统计覆盖完整读取和可见行绘制。耗时包含全量结果校验，两版均未使用预先加载的数据。

## 逐轮明细

表中 b 是原版，a 是优化版。相邻两组交换两版的运行顺序，保留全部正式结果。

| 运行顺序 | 原版打开 ms | 新版打开 ms | 原版刷新 ms | 新版刷新 ms | 原版全程独占峰值 MiB | 新版全程独占峰值 MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [b52](../../out/verification/trash-fast/b52/summary.json) → [a52](../../out/verification/trash-fast/a52/summary.json) | 1696.1 | 487.8 | 1205.1 | 347.6 | 191.39 | 186.13 |
| [a53](../../out/verification/trash-fast/a53/summary.json) → [b53](../../out/verification/trash-fast/b53/summary.json) | 1337.7 | 535.8 | 1148.3 | 317.9 | 190.96 | 185.08 |
| [b54](../../out/verification/trash-fast/b54/summary.json) → [a54](../../out/verification/trash-fast/a54/summary.json) | 1435 | 470 | 1164.3 | 305.1 | 194.49 | 174.56 |
| [a55](../../out/verification/trash-fast/a55/summary.json) → [b55](../../out/verification/trash-fast/b55/summary.json) | 1257.4 | 422.1 | 1305.7 | 281.9 | 191.63 | 185.63 |
| [b56](../../out/verification/trash-fast/b56/summary.json) → [a56](../../out/verification/trash-fast/a56/summary.json) | 1397.3 | 438.1 | 1221.9 | 318.1 | 195.49 | 185.65 |
| [a57](../../out/verification/trash-fast/a57/summary.json) → [b57](../../out/verification/trash-fast/b57/summary.json) | 1192 | 418.1 | 1071.9 | 349 | 194.48 | 182.77 |

## 保持离屏帧率，移除画面捕获

[无画面捕获的驱动](../../out/verification/trash-fast/measure-clean.cjs)保留和原场景完全一样的离屏窗口设置与下一帧计时，移除测试脚本的 paint 事件监听和保存最近一帧的 WeakMap。应用文件、操作顺序、进程树采样和校验标准相同。该组结果单列。

[对照组逐轮数据](../../out/verification/trash-fast/comparison-clean.csv) · [对照组汇总](../../out/verification/trash-fast/comparison-clean.json)

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 打开读取耗时 | 1301.50 ms | 334.00 ms | -74.3% |
| 刷新读取耗时 | 1091.50 ms | 301.00 ms | -72.4% |
| 打开到帧回调 | 1368.50 ms | 402.80 ms | -70.6% |
| 刷新到帧回调 | 1139.05 ms | 341.00 ms | -70.1% |
| 打开独占工作集峰值 | 189.06 MiB | 177.54 MiB | -6.1% |
| 刷新独占工作集峰值 | 173.76 MiB | 179.68 MiB | 3.4% |
| 全程独占工作集峰值 | 189.06 MiB | 179.68 MiB | -5% |
| 打开私有提交峰值 | 317.33 MiB | 304.98 MiB | -3.9% |
| 刷新私有提交峰值 | 303.96 MiB | 318.86 MiB | 4.9% |
| 全程私有提交峰值 | 317.33 MiB | 318.86 MiB | 0.5% |
| 打开工作集合计峰值 | 631.24 MiB | 624.87 MiB | -1% |
| 刷新工作集合计峰值 | 626.89 MiB | 626.94 MiB | 0% |
| 全程工作集合计峰值 | 631.24 MiB | 626.94 MiB | -0.7% |

按相同的下一帧标准，新版打开 6/6 次低于 1 秒，最慢 578.1 ms。刷新 6/6 次低于 1 秒，最慢 400.8 ms。每次读取均有 5,836 项，采样间隔中位数 16 ms，最长 84 ms。

去掉测试脚本的帧保存回调后，全程独占工作集峰值下降 5.0%，刷新阶段的峰值仍增加了 5.93 MiB。单独移除这个回调不能消除离屏模式中的差异。

## 不复制离屏画面的独立对照

原测试驱动开启 Electron 离屏模式，在主进程保留最近一帧软件渲染位图供检查。为确认这种额外开销对结果的影响，使用[隐藏窗口驱动](../../out/verification/trash-fast/measure-view.cjs)再次运行两版。仍禁用硬件加速，使用隐藏的普通窗口，关闭离屏模式和帧捕获，其余操作、计时和采样保持一致。这组数据独立计算，没有与原场景合并。[这一组帧记录示例](../../out/verification/trash-fast/a62/result.json)中，读取完成后仍等待下一帧，所有轮次的最后两帧间隔为 967.0 至 1,016.9 ms，中位数 1,010.6 ms，耗时包含等待回调的时间。该组主要用于核对内存，保留耗时供复查。

[对照组逐轮数据](../../out/verification/trash-fast/comparison-view.csv) · [对照组汇总](../../out/verification/trash-fast/comparison-view.json)

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 打开读取耗时 | 1338.50 ms | 342.00 ms | -74.4% |
| 刷新读取耗时 | 1029.50 ms | 291.00 ms | -71.7% |
| 打开到帧回调 | 2956.85 ms | 1963.75 ms | -33.6% |
| 刷新到帧回调 | 2388.40 ms | 1368.80 ms | -42.7% |
| 打开独占工作集峰值 | 151.44 MiB | 140.50 MiB | -7.2% |
| 刷新独占工作集峰值 | 169.07 MiB | 156.07 MiB | -7.7% |
| 全程独占工作集峰值 | 169.07 MiB | 156.07 MiB | -7.7% |
| 打开私有提交峰值 | 284.60 MiB | 264.78 MiB | -7% |
| 刷新私有提交峰值 | 300.99 MiB | 286.74 MiB | -4.7% |
| 全程私有提交峰值 | 300.99 MiB | 286.74 MiB | -4.7% |
| 打开工作集合计峰值 | 584.53 MiB | 567.25 MiB | -3% |
| 刷新工作集合计峰值 | 603.22 MiB | 585.41 MiB | -3% |
| 全程工作集合计峰值 | 603.22 MiB | 585.41 MiB | -3% |

按相同的下一帧标准，新版打开 0/6 次低于 1 秒，最慢 1965.3 ms。刷新 0/6 次低于 1 秒，最慢 1370.9 ms。每次读取均有 5,836 项，采样间隔中位数 16 ms，最长 77 ms。

## 为什么能加快

[上一版首次诊断](../../out/verification/trash-fast/b01/summary.json)中，打开耗时 1,279 ms，读取就用了 1,200 ms。刷新耗时 1,029 ms，读取占 985 ms。主要开销集中在 Windows Shell 枚举和逐项查询属性。单次诊断不纳入同场景对比表。

- [快速读取](../../apps/main/src/main/providers/trash/TrashMetadata.cs)使用当前用户在本地固定盘和可移动盘的回收站目录，按后缀配对 $I 元数据与 $R 条目。仅读取元数据，跳过没有配对的孤立记录。版本、文件大小、UTC 删除时间、原路径的解析依据 [Windows Recycle.Bin 格式说明](https://github.com/libyal/dtformats/blob/main/documentation/Windows%20Recycle.Bin%20file%20formats.asciidoc)。该格式不是稳定的应用程序接口，无法识别时改用 Shell。
- 读取、类型查询都限制为最多 4 路并行。遇到可作为文件夹打开的压缩包，使用 [Windows Shell 的文件属性查询](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shgetfileinfow)判断。扩展名分类只在当前扫描共享，快捷方式逐条判断。[输出](../../apps/main/src/main/providers/trash/TrashReader.cs)按原顺序每 128 项提交一批。
- 每次打开和刷新都重新扫描。结束前重新检查回收站目录集合和修改时间。如果检查失败、存在重解析点、配对的记录损坏、版本不兼容或单盘临时索引达到安全上限（65,536 个名称），丢弃这次数据，使用完整 Shell 读取。若辅助程序不可用，继续使用 PowerShell。兼容读取不承诺一秒内完成。
- 曾尝试叠加 [SHQueryRecycleBin 计数](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shqueryrecyclebinw)。同一候选版[带额外计数](../../out/verification/trash-fast/trialOne/summary.json)打开耗时 1,308 ms，[移除计数](../../out/verification/trash-fast/trialTwo/summary.json)后为 801 ms。最终方案保留扫描中的一致性检查，并将独立 Shell 逐项比对放在验收阶段。

## 内存峰值处理

[第一版候选的 6 组对照](../../out/verification/trash-fast/comparison-first.csv)显示，虽然读取器本身更小，刷新阶段进程树独占工作集峰值从 187.73 MiB 升到了 196.32 MiB，打开阶段也从 225.22 MiB 升到了 226.70 MiB。一次打开耗时 5.75 秒。该候选未交付。针对这次观测做了两项调整。

- 开始阶段偶尔仍有侧栏盘符查询进程运行。[盘符查询](../../apps/main/src/main/providers/drive/windows.ts)改用项目内已有的 Windows 原生模块异步取容量，保留盘符显示、并发请求合并及 PowerShell 备用路径。
- 刷新时[保留当前列表和滚动位置](../../apps/renderer/src/features/trash/TrashPane.tsx)，禁用条目操作，显示刷新状态。[文件状态](../../apps/renderer/src/stores/file/trash-slice.ts)逐项比较重新读取的内容和顺序，完全一致才沿用旧视图，避免重复排序和重新挂载。测试必须等刷新提示消失、子进程退出且新数据回到应用后才结束。

[第二版候选的 6 组对照](../../out/verification/trash-fast/comparison-second.csv)中，打开和刷新中位数为 495.95 ms 和 371 ms，分别有 5 次和 6 次低于 1 秒。全流程独占工作集峰值从 199.95 MiB 降至 194.52 MiB，但刷新期间私有提交峰值从 326.02 MiB 升至 329.37 MiB。因此继续减少分配。

第三版用 Windows 目录枚举按名称建立临时索引，处理到对应批次才拼接完整路径，减少扫描时同时保留的文件对象和字符串。在回收站加载期间暂停侧栏和标签的过渡动画，减少额外绘制。[第三版实测](../../out/verification/trash-fast/comparison-third.csv)打开、刷新中位数降到 455.55 ms、371.30 ms，全部低于 1 秒。全程峰值降低，但刷新独占工作集峰值由 178.54 MiB 增至 195.15 MiB。分进程采样中，刷新时读取器峰值已从 19.25 MiB 降到 13.50 MiB，内存增长主要来自主进程。

第四版减少了[主进程](../../apps/main/src/main/providers/trash/windows.ts)的工作量。辅助程序直接输出界面所需的完整原路径和字段，避免对每条数据拆分路径、再拼接、再创建一份对象。主进程检查字段后直接复用解析结果，仍可处理备用读取器的旧格式。

[第四版与原版的对照](../../out/verification/trash-fast/comparison-fourth.csv)中，全程峰值下降到 184.00 MiB。离屏刷新期间的独占工作集峰值仍从 178.02 MiB 上升到 184.00 MiB。[独立隐藏窗口复测](../../out/verification/trash-fast/comparison-view-fourth.csv)的刷新峰值从 170.81 MiB 降到 155.63 MiB。离屏渲染、主进程中保留画面和两种模式的帧调度有差异，无法将峰值差直接归因于其中一个因素。

最终版利用回收站固定的 32 像素行高，按实际滚动位置和窗口高度计算行号，只生成可见行和上下各 6 行，去掉了全列表逐项保存的布局信息。将列表和加载状态分开，刷新时数据没有变化就不重新创建可见行。窗口尺寸变化后通过 ResizeObserver 更新范围。

第一轮候选测试时有 5,835 项，之后变为 5,836 项。每轮都重新跑了旧版基线，同场景对比表只计算最终一轮的配对数据。

## 数据与时间核验

旧读取器把 Windows 返回的未标明时区的 UTC 时间按本地时间转换，在本机比资源管理器早 8 小时。新版按 UTC 解释，保留与 Shell 一致的秒精度。直接读取、Shell 和 PowerShell 三条路径均采用相同规则。

[包内读取器对照](../../out/verification/trash-fast/packaged-equivalence.json)先记录两版未转换的摘要，再按本机时区换算旧时间，逐项检查回收站路径、原目录、文件名、大小、删除时间及文件夹标记。换算后 6 个字段和条目顺序均一致。新版与修正后的 Shell 路径未经换算便得到相同摘要。

## 复测方法与边界

1. [隐藏窗口驱动](../../out/verification/trash-fast/measure.cjs)用同一 Electron 加载各自的已打包应用和随包读取器。每轮独立配置，在测试目录等待 1 秒，打开回收站，按名称排序，滚到底部，点击刷新。禁止还原、删除和清空真实回收站。只记录总数、耗时和整体摘要，不保存真实条目或界面截图。
2. 从点击事件前计时，等待加载提示消失、可见行存在并完成下一次帧回调。每次都核对请求次数、读取进程、内容摘要、状态栏数量、列表高度和末行可见性。使用两版同一轮交替复测计算变化，先前报告中的单次结果和原型试跑均不参与计算。文件系统缓存未清空，绝对耗时会受到机器负载、条目数和存储速度影响。
3. [Windows 采样](../../out/verification/trash-fast/measure.ps1)覆盖本轮 Electron 根进程及子孙进程，包含读取器和控制台宿主。每约 85 ms 更新进程名单，实际内存采样间隔中位数 16 ms，最长 271 ms。单阶段从点击前 100 ms 至绘制后 600 ms，全流程覆盖打开、排序、滚动和刷新。先按同一时间汇总，再取最高值。独占工作集不重复计入共享页，工作集合计可能重复计算。离屏软件渲染与正常桌面的绝对用量可能不同，短于采样间隔的尖峰可能漏计。
4. 用[汇总脚本](../../out/verification/trash-fast/compare-results.cjs)校验每轮摘要与独立结果吻合，计算中位数、最慢耗时和各阶段内存峰值。

## 功能与交付验证

- [20,037 项模拟列表](../../out/verification/trash-fast/fixture.json)覆盖首次失败、重试、名称排序、窗口缩放、跳到中段、滚到最后一条、选中状态、延迟刷新的操作保护和空列表。列表中段只渲染了 36 行，[末行可见](../../out/verification/trash-fast/preview-bottom.png)，[刷新中保留选择且禁用清空](../../out/verification/trash-fast/preview-pending.png)。截图内的回收站条目是模拟数据。
- 模拟首次读取器不可用，检查 [Shell 兼容路径](../../out/verification/trash-fast/shell.json)。再模拟两个原生入口都不可用，检查 [PowerShell 路径](../../out/verification/trash-fast/fallback.json)。两者都在真实回收站打开、刷新各一次，条目总数和摘要与快速读取一致。这两次功能检查中，Shell 打开和刷新分别耗时 2,763.0 ms、2,265.8 ms，PowerShell 分别耗时 4,275.3 ms、4,534.7 ms。每条路径只验证一次，包含失败后重试的时间，不计入快速读取的基准。
- [资源管理器时间抽查](../../out/verification/trash-fast/system-time.json)覆盖 40 项，按系统显示的分钟精度核对，旧版 0 项吻合，修正后 40 项吻合。
- [类型检查](../../out/verification/trash-fast/typecheck.log)、[生产构建](../../out/verification/trash-fast/build.log)、[Windows x64 打包](../../out/verification/trash-fast/package.log)及 [NSIS 安装包构建](../../out/verification/trash-fast/setup.log)通过。[完整回归](../../out/verification/trash-fast/regression.log)共 736 项通过、13 项跳过、0 失败。跳过项涉及 macOS 回收站、手动剪贴板、跨卷移动、RAR 和 NanaZip 实机用例。
- [打包校验](../../out/verification/trash-fast/package-check.json)核对了 26 份应用文件、5 份压缩工具资源、随包回收站读取器及安装包 SHA-512。安装包 SHA-256 为 `6eecfad1a32a2866cdf5de809b16bdf3285cd15a39757b243656d4632ba0fd98`。构建产物未签名，未覆盖本机安装。
