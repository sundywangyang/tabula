# Windows 回收站刷新内存复测

2026 年 12 月 28 日 · Tabula 0.1.0 · Windows x64 · Electron 33.4.11

[免安装版](../../release/trash-peak/win-unpacked/Tabula.exe) · [安装包](../../release/trash-peak-setup/Tabula-0.1.0-Setup.exe) · [逐轮数据](../../out/verification/trash-peak/comparison.csv) · [复测汇总](../../out/verification/trash-peak/comparison.json) · [峰值时刻的进程构成](../../out/verification/trash-peak/breakdown.json)

## 验收

四项通过。对[上次报告](./windows-trash-fast-2026-12-28.md)中出现增量的两项，沿用最初优化前的峰值作为固定上限，同时核对三版在本次同场景的最高值。时间用最慢一次验收。每次打开和刷新都完成一次新的全量读取。

| 指标 | 上次优化前 | 上次优化后 | 本次新版 | 距固定上限的余量 |
| --- | ---: | ---: | ---: | ---: |
| 刷新时进程树独占工作集峰值 | 180.770 MiB | 186.125 MiB | **176.824 MiB** | 3.946 MiB |
| 全流程进程树私有提交峰值 | 323.508 MiB | 324.840 MiB | **308.211 MiB** | 15.297 MiB |

新版 6 次打开耗时 424.8–588.1 ms，6 次刷新耗时 311.7–423.2 ms。12 次均低于 1,000 ms。

## 本次同场景三版对照

每版 6 次独立启动，共 18 轮。b 是最初的 Windows Shell 版，p 是上次快速读取版，a 是这次的按需加载版。每组三版各运行一次，遍历全部 6 种顺序。同一台电脑的真实回收站有 5,836 项，36 次读取均完整返回。保留全部正式轮次，试跑数据单独存放。

| 指标 | 最初版 b | 上一版 p | 新版 a | 新版相对上一版 |
| --- | ---: | ---: | ---: | ---: |
| 打开中位数 | 1,558.80 ms | 479.05 ms | 501.35 ms | +22.30 ms |
| 刷新中位数 | 1,261.65 ms | 331.40 ms | 341.45 ms | +10.05 ms |
| 最慢打开 | 1,711.9 ms | 1,153.9 ms | 588.1 ms | −565.8 ms |
| 最慢刷新 | 1,482.5 ms | 407.6 ms | 423.2 ms | +15.6 ms |
| 刷新独占工作集峰值 | 193.059 MiB | 187.070 MiB | **176.824 MiB** | −10.246 MiB |
| 全程私有提交峰值 | 324.242 MiB | 317.363 MiB | **308.211 MiB** | −9.152 MiB |
| 打开独占工作集峰值 | 196.809 MiB | 180.488 MiB | 171.184 MiB | −9.304 MiB |
| 全程独占工作集峰值 | 196.809 MiB | 187.070 MiB | 176.824 MiB | −10.246 MiB |
| 全程工作集合计峰值（含共享页） | 644.066 MiB | 634.156 MiB | 624.137 MiB | −10.019 MiB |

新版相对上一版的耗时中位数略有上升。相对最初版，打开和刷新中位数分别下降 67.8% 和 72.9%。上次的历史记录只用于固定上限和定位原因，本次对比使用重新跑出的三版数据。

| 轮次 | 顺序与原始汇总 | 新版打开 ms | 新版刷新 ms | 新版刷新独占峰值 MiB | 新版全程提交峰值 MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | [b01](../../out/verification/trash-peak/b01/summary.json) → [p01](../../out/verification/trash-peak/p01/summary.json) → [a01](../../out/verification/trash-peak/a01/summary.json) | 588.1 | 423.2 | 172.266 | 305.652 |
| 2 | [a02](../../out/verification/trash-peak/a02/summary.json) → [p02](../../out/verification/trash-peak/p02/summary.json) → [b02](../../out/verification/trash-peak/b02/summary.json) | 424.8 | 327.4 | 158.887 | 288.352 |
| 3 | [p03](../../out/verification/trash-peak/p03/summary.json) → [b03](../../out/verification/trash-peak/b03/summary.json) → [a03](../../out/verification/trash-peak/a03/summary.json) | 482.8 | 342 | 159.566 | 290.781 |
| 4 | [a04](../../out/verification/trash-peak/a04/summary.json) → [b04](../../out/verification/trash-peak/b04/summary.json) → [p04](../../out/verification/trash-peak/p04/summary.json) | 458.6 | 340.9 | 159.047 | 296.848 |
| 5 | [b05](../../out/verification/trash-peak/b05/summary.json) → [a05](../../out/verification/trash-peak/a05/summary.json) → [p05](../../out/verification/trash-peak/p05/summary.json) | 519.9 | 311.7 | 163.508 | 294.156 |
| 6 | [p06](../../out/verification/trash-peak/p06/summary.json) → [a06](../../out/verification/trash-peak/a06/summary.json) → [b06](../../out/verification/trash-peak/b06/summary.json) | 532.1 | 376.6 | 176.824 | 308.211 |

## 峰值从哪里来

上次的两个差值发生在不同轮次。把[上次逐轮采样](../../out/verification/trash-fast/comparison.json)按点击时刻对齐，刷新独占峰值发生在 a52 的第 204 ms，首批数据在第 194 ms 到达。全程私有提交峰值发生在 a56 刷新后的第 207 ms，首批数据在第 163 ms 到达。此时主进程还保留着打开、排序和滚动后的分配，刷新读取器已经开始提交数据。旧版读取较慢，历史上它的全程提交峰值出现在打开阶段。两个版本各自的峰值发生在不同时间，不能将差值单独归因于读取器。

下面每行取同一份采样里同时存活的全部进程。数值没有把不同时间的单进程最大值相加。其他进程包括渲染进程、GPU 进程及控制台宿主。单位均为 MiB。

| 场景及峰值类型 | 时刻 | 主进程 | 读取器 | 其他进程 | 同时合计 |
| --- | --- | ---: | ---: | ---: | ---: |
| 上次最初版 b55 独占 | 刷新后 1,150 ms | 95.207 | 17.602 | 67.961 | 180.770 |
| 上次快速版 a52 独占 | 刷新后 204 ms | 105.535 | 8.434 | 72.156 | 186.125 |
| 上次最初版 b56 提交 | 打开期间 | 189.250 | 12.930 | 121.328 | 323.508 |
| 上次快速版 a56 提交 | 刷新后 207 ms | 159.832 | 22.309 | 142.699 | 324.840 |
| 本次上一版 p05 独占 | 刷新后 198 ms | 106.793 | 8.695 | 71.582 | 187.070 |
| 本次新版 a06 独占 | 刷新后 284 ms | 89.621 | 13.477 | 73.727 | 176.824 |
| 本次上一版 p05 提交 | 刷新后 198 ms | 158.215 | 19.508 | 139.641 | 317.363 |
| 本次新版 a06 提交 | 刷新后 284 ms | 141.090 | 24.098 | 143.023 | 308.211 |

本次刷新前最后一个采样点，主进程独占工作集的 6 轮中位数从 91.525 MiB 降到 76.391 MiB。两项峰值发生时，主进程的占用分别比上一版少 17.172 MiB 和 17.125 MiB。读取器在各自峰值时用量略高，进程树总量仍下降。进程计数器可以定位哪个进程占用较多，无法精确推算单个 JavaScript 模块的常驻内存。

## 改动与取舍

- [主进程构建配置](../../electron.vite.config.ts)原先会把动态导入也打进单一入口，导致 XLSX、JSZip 等解析模块在文件浏览时一起加载。现在单独打包 CommonJS 共享代码，避免首次调用文档解析时反向加载主入口、重复注册 IPC。
- [RTF 转换器](../../apps/main/src/main/fs/rtf.ts)推迟到需要预览有效文档时才加载。[手动更新](../../apps/main/src/main/infra/updater.ts)仅在实际检查更新时加载客户端，查询状态和开发模式均不触发。保留手动下载和安装，重复检查只注册一次事件。
- [实际打包入口字节数](../../out/verification/trash-peak/bundle-sizes.json)从 2,749,562 降到 740,466，减少 73.1%。解析和更新能力随包保留，首次使用各功能时会有加载成本。已经用过这些功能的会话可能保留模块，未将本次冷启动后的节省外推到所有长期使用场景。
- 保持回收站读取、批次、内容校验、刷新触发时机和界面逻辑不变。没有增加等待、跳过扫描、强制回收内存或减少显示条目。

## 复测方法与验证

1. [测试驱动](../../out/verification/trash-peak/measure.cjs)使用相同版本的隐藏 Electron、软件离屏绘制和各自的打包资源。进入测试目录后等待 1 秒，点击回收站，按名称排序，滚到末行，再点刷新。每次从点击计时到完整读取、新数据返回、加载提示消失和可见行完成下一帧回调。所有真实回收站写操作均禁用。
2. [独立数据核对](../../out/verification/trash-peak/packaged-equivalence.json)按顺序校验 5,836 项的名称、路径、大小、删除时间和目录标记。最初版使用上次已确认的时区修正，上一版与新版原始摘要一致。每次均核对独立读取器、正常退出、请求次数、状态栏数量、列表高度、末行和数据摘要。
3. [内存采样](../../out/verification/trash-peak/measure.ps1)约每 85 ms 更新进程列表，采样间隔中位数 16 ms、最长 267 ms。每个动作从点击前 100 ms 至绘制后 600 ms，全程覆盖打开、排序、滚动、刷新。独占工作集表示独占的驻留物理内存，私有提交表示进程私有的已提交内存，工作集合计可能重复计算共享页。短时尖峰可能漏采，本机离屏数据不保证其他机器、其他负载或回退路径同样低于 1 秒。
4. [对照汇总脚本](../../out/verification/trash-peak/compare-results.cjs)与[分进程分析脚本](../../out/verification/trash-peak/breakdown.cjs)保留在验证目录。[打包功能检查](../../out/verification/trash-peak/modules.json)连续两次搜索 DOCX、XLSX 并预览 RTF，确认应用入口只初始化一次。更新请求、下载、安装使用本地模拟，未联网更新或安装。[模拟 20,037 项列表](../../out/verification/trash-peak/fixture.json)、[Shell 回退](../../out/verification/trash-peak/shell.json)、[PowerShell 回退](../../out/verification/trash-peak/fallback.json)均通过。
5. [新增更新组件测试](../../apps/main/src/main/infra/__tests__/updater.test.ts)覆盖空闲查询、开发模式和并发首次检查。[定向测试](../../out/verification/trash-peak/focused.log)通过 59 项，跳过 7 项。[完整回归](../../out/verification/trash-peak/regression.log)通过 739 项，跳过 13 项，失败 0 项。跳过项包括 macOS 回收站、跨卷移动、剪贴板手动检查、RAR 及 NanaZip 实机用例。
6. [类型检查](../../out/verification/trash-peak/typecheck-with-tests.log)、[生产构建](../../out/verification/trash-peak/build.log)、[Windows x64 打包](../../out/verification/trash-peak/package.log)和 [NSIS 构建](../../out/verification/trash-peak/setup.log)通过。[包内一致性校验](../../out/verification/trash-peak/package-check.json)覆盖 32 份应用文件、5 份压缩工具资源、回收站读取器和安装包 SHA-512。安装包未签名，未覆盖本机安装。安装包 SHA-256 为 `2b4e63b5b73cca63dc9f95282147baa27b19825e020a26c4cf11ff49d6989055`。
