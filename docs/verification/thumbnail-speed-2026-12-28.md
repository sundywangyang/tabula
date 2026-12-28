# Tabula Windows 缩略图首载复测

2026 年 12 月 28 日 · Windows x64 · Tabula 0.1.0 · Electron 33.4.11

[打开交互对比](../../out/verification/macos/performance/thumbnails.html) · [逐轮 CSV](../../out/verification/macos/performance/thumb-comparison.csv) · [汇总 JSON](../../out/verification/macos/performance/thumb-comparison.json) · [Windows 测试版](../../release/thumbnail-final/win-unpacked/Tabula.exe)

原场景中新请求的 33 张图平均从 534.5 ms 降到 **100.5 ms**，缩短 434 ms。切换窗口内主进程峰值从 122.10 降至 **120.07 MiB**。两轮都返回了完整的 48 张缩略图。相较历史的 560 ms 和 133 ms 均更快。

**适用范围有限。** 原样本含大量副本。48 张不同图片的对照组平均从 480 ms 增至 629 ms。完整流程的进程树峰值比旧版高 4 KiB，峰值出现在分屏操作中。

## 原因与改动

[上一轮记录](./startup-directory-peaks-2026-12-28.md)中，原先将大图完整解码再缩放，33 张用时 133 ms，主进程最高 RSS 为 158.76 MiB。改用系统缩图后首次用时 560 ms，最高 RSS 降到 120.85 MiB。再次访问相同路径时为 148 ms。Windows 共享缓存没有清空，也没有直接观测命中率。

[Electron 33.4.11 的 Windows 实现](https://github.com/electron/electron/blob/v33.4.11/shell/common/api/electron_api_native_image_win.cc#L34-L90)在返回 Promise 前同步调用系统缩略图服务。旧版按路径缓存，跨路径的副本也会反复调用。单独计时的两次诊断里，25 次系统调用分别在主线程占用 [382.87 ms](../../out/verification/macos/performance/run17/spans.json) 和 [579.28 ms](../../out/verification/macos/performance/run22/spans.json)，占批次总耗时的 84% 和 85%。第二次诊断也记录了 JPEG 编码时间。

| 诊断 | 首屏系统缩图次数 | 首屏编码次数 | 网格系统缩图次数 | 同步占用 ms | 网格本地解码次数 | 网格编码次数 | 编码 ms | 网格总耗时 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [优化前 run22](../../out/verification/macos/performance/run22/spans.json) | 11 | 15 | 25 | 579.28 | 8 | 33 | 7.95 | 682 |
| [优化后 run34](../../out/verification/macos/performance/run34/spans.json) | 3 | 4 | 0 | 0 | 0 | 0 | 0 | 138 |

表中两轮缩短了操作间的等待时间并对原生调用单独计时，只用于定位瓶颈。文件打开和读取是异步的，等待时间可能与系统调用重叠，不能逐项相加。

- [主进程](../../apps/main/src/main/fs/thumbnail.ts)保持两路生成、200 项缓存以及原有按路径、时间戳和大小的失效规则。同一批次或已有缓存中存在相同大小的候选时，才考虑按内容复用。匹配时沿用已完成或正在生成的缩图，每个文件保留自己的时间戳和大小。
- [文件读取](../../apps/main/src/main/fs/image-dimensions.ts)仅在 Windows 上为不超过 1 MiB 的 PNG/JPEG 候选分块计算整个文件的 SHA-256，排除 UNC 路径。两块 64 KiB 缓冲区循环使用。生成后复查源文件时间和大小，避免把变化中的内容共享给其他路径。大图保留系统缩图路径。没有增加缓存容量、预生成图片或保留整张位图。
- [界面](../../apps/renderer/src/features/file-list/views/FileThumb.tsx)在虚拟列表重新挂载时直接显示版本匹配的缓存。普通文档和图像占位图沿用原 SVG 图形，由多个条目共享资源，减少重复创建图形节点。

## 同场景测量

### 原始样本

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 首屏 15 张平均耗时（ms） | 444.5 | 260 | -41.5% |
| 首次切至网格，新增 33 张平均耗时（ms） | 534.5 | 100.5 | -81.2% |
| 切换窗口内主进程最高 RSS（MiB） | 122.1 | 120.07 | -1.7% |
| 切换窗口内主进程最大波动范围（MiB） | 2.77 | 0.29 | -89.5% |
| 启动阶段主进程最高 RSS（MiB） | 122.08 | 121.72 | -0.3% |
| 三轮网格操作的进程树独占工作集峰值（MiB） | 148.48 | 147.39 | -0.7% |

主进程 RSS 在点击网格前 500 ms 到之后 2,100 ms 之间统计。约每 40 ms 采一次，另在 IPC 请求开始和返回时采样。波动范围按每轮最高值减最低值计算，再取两轮中较大者。15 张和 33 张分别从该批主进程收到第一个请求算到最后一个结果返回，未计入浏览器最终绘制。RSS 包括共享页。进程树独占工作集来自 Windows 约 1 秒一次的采样，只计算该次 Electron 的根进程及其子进程。

### 48 张内容各异的附加对照

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 首屏 15 张平均耗时（ms） | 354.5 | 338 | -4.7% |
| 首次切至网格，新增 33 张平均耗时（ms） | 480 | 629 | +31.0% |
| 切换窗口内主进程最高 RSS（MiB） | 124.84 | 122.19 | -2.1% |
| 切换窗口内主进程最大波动范围（MiB） | 2.48 | 2.25 | -9.3% |
| 启动阶段主进程最高 RSS（MiB） | 123.57 | 122.99 | -0.5% |
| 三轮网格操作的进程树独占工作集峰值（MiB） | 153.82 | 153.72 | -0.1% |

两组内的前后样本逐字节相同。原样本只有 4 种 PNG 内容，每种 12 份。附加对照保留文件名和尺寸，换成 48 种合成图案。两组 PNG 合计分别为 7,620,540 和 49,884,944 字节。不同内容没有跨路径复用收益，附加对照的速度还受系统缓存、磁盘和调度影响。每版每组两轮，不能据此预测任意照片目录的加速幅度。

**对照组网格耗时上升 31.0%。** 这组的 48 个文件中，只有 10 张 3,147,780 字节的图存在同大小候选，均超过摘要上限，其他 38 张大小各异。按代码，这组不会计算内容摘要，也不会减少系统缩图次数。

按[逐次返回间隔](../../out/verification/macos/performance/thumb-intervals.json)拆分，从开始到首次返回、此后相邻两次返回之间的时间分别计入后一个结果。25 个长边超过 128 像素的结果占用的间隔合计，旧版两轮为 563、367 ms，新版为 463、749 ms。8 个小图的相应间隔分别为 20、10 ms 和 21、25 ms。差异集中在大图返回前，但间隔包括并发请求的处理和等待。补充的系统调用计时任务因自动权限审核两次超时未能启动。对照组无法单独量出系统调用耗时，也不能断定本次改动导致了全部差异。

### 逐轮记录

下表时间单位为 ms，内存单位为 MiB。原样本和不同内容样本的耗时各自按两轮取均值，峰值取较高的一次。

| 样本 | 轮次 | 首屏 ms | 首次网格 ms | 最低 RSS | 最高 RSS | 波动 | 网格进程树峰值 | 返回成功 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 原样本 · 前 | [run18](../../out/verification/macos/performance/run18/high.jsonl) | 440 | 542 | 119.62 | 122.10 | 2.48 | 148.48 | 48/48 |
| 原样本 · 前 | [run19](../../out/verification/macos/performance/run19/high.jsonl) | 449 | 527 | 119.30 | 122.07 | 2.77 | 148.35 | 48/48 |
| 原样本 · 后 | [run28](../../out/verification/macos/performance/run28/high.jsonl) | 299 | 95 | 119.78 | 120.07 | 0.29 | 147.39 | 48/48 |
| 原样本 · 后 | [run29](../../out/verification/macos/performance/run29/high.jsonl) | 221 | 106 | 119.64 | 119.85 | 0.21 | 145.89 | 48/48 |
| 不同内容 · 前 | [run21](../../out/verification/macos/performance/run21/high.jsonl) | 316 | 583 | 122.36 | 124.84 | 2.48 | 151.92 | 48/48 |
| 不同内容 · 前 | [run36](../../out/verification/macos/performance/run36/high.jsonl) | 393 | 377 | 120.40 | 122.61 | 2.21 | 153.82 | 48/48 |
| 不同内容 · 后 | [run30](../../out/verification/macos/performance/run30/high.jsonl) | 279 | 484 | 119.15 | 120.71 | 1.56 | 153.72 | 48/48 |
| 不同内容 · 后 | [run35](../../out/verification/macos/performance/run35/high.jsonl) | 397 | 774 | 119.94 | 122.19 | 2.25 | 152.44 | 48/48 |

## 完整流程

每版两轮，按旧、新、新、旧的顺序。CPU 按 16 个逻辑处理器归一，内存为进程树独占工作集，单位 MiB。两轮均值按采样时长加权，峰值取两轮内最高采样值。操作期从浏览开始至分屏操作结束。

| 指标 | 优化前 | 优化后 | 变化 |
| --- | ---: | ---: | ---: |
| 网格阶段峰值 | 150.9 | 147.8 | -2.1% |
| 全程峰值 | 161.4414 | 161.4453 | +4 KiB |
| 操作期平均内存 | 145.2 | 147.2 | +1.4% |
| 网格平均 CPU | 0.491% | 0.334% | -0.157 个百分点 |
| 操作期平均 CPU | 0.377% | 0.396% | 0.019 个百分点 |

| 版本 | 轮次 | 网格峰值 | 全程峰值 | 采样数 |
| --- | --- | ---: | ---: | ---: |
| 优化前 | [run20](../../out/verification/macos/performance/run20/events.jsonl) | 146.6 | 149.7 | 119 |
| 优化前 | [run33](../../out/verification/macos/performance/run33/events.jsonl) | 150.9 | 161.4 | 119 |
| 优化后 | [run31](../../out/verification/macos/performance/run31/events.jsonl) | 145.8 | 158.4 | 120 |
| 优化后 | [run32](../../out/verification/macos/performance/run32/events.jsonl) | 147.8 | 161.4 | 119 |

[优化前采样](../../out/verification/macos/performance/thumb-old.csv) · [优化后采样](../../out/verification/macos/performance/thumb-new.csv) · [中间版记录](../../out/verification/macos/performance/intermediate-thumb-comparison.json)

四次全程最高值均出现在分屏阶段。两版全程峰值按一位小数显示都为 161.4 MiB。[旧版原始计数](../../out/verification/macos/performance/run33/samples.jsonl)为 169,283,584 字节，[新版原始计数](../../out/verification/macos/performance/run32/samples.jsonl)为 169,287,680 字节，差 4 KiB。两轮之间的波动远大于该差值。**缩略图阶段的峰值降低了，全程峰值按字节计略高**，不能推断所有场景都不会增加。操作期平均内存上升 2.0 MiB。旧版 run20 网格阶段有多个进程的独占工作集同时下降，网络服务从约 6.9 降到 3.6 MiB，另外三轮未出现同幅度变化。

仅改主进程时，run24 和 run25 首次网格为 101 和 103 ms，但进程树在网格阶段采到 151.84 MiB，run27 全流程的分屏阶段达到 163.0 MiB。最终版加入界面调整后重新进行上述测试。各轮渲染进程初始占用和 Windows 回收工作集的时点不同，不能将跨轮差值全部归因于代码。1 秒采样也可能错过短峰值。

## 复现和校验

Windows 11 10.0.26300，i5-12600KF，31.8 GiB RAM。每轮使用独立目录副本和全新应用配置，项目自带 Electron 分别载入旧版和新版的 app.asar。1280 × 820，隐藏窗口、页面可见、GPU 合成启用。使用隔离的剪贴板和删除接口。未清空操作系统缓存，没有测量系统服务或其他应用的内存。

1. 2,000 个文件，原样本共 8,527,880 字节，根目录 416 项。首屏后等待 2.7 秒，待机 22 秒。12 次目录切换并滚动，网格与详情往返 3 轮。高频追踪每轮均校验 15 + 33 个成功结果，长边 128 像素。
2. 独立的完整流程不注入高频计时代码，继续执行 6 次全局搜索，每次命中 304 项，5 次 Markdown 预览，3 次分屏滚动和合并，最后静置 35 秒。采样规则与上轮一致。用[验证脚本](../../out/verification/macos/performance/verify-thumb-pairs.cjs)比对两版驱动、样本字节、图像返回数和阶段日志。
3. [类型检查](../../out/verification/macos/typecheck-thumbnails.log)、[生产构建](../../out/verification/macos/build-thumbnails.log)和 [28 项专项测试](../../out/verification/macos/targeted-thumbnails.log)通过。受限环境有两个链接操作返回 EPERM，使用普通 Windows 用户权限重新执行[完整回归](../../out/verification/macos/regression-thumbnail.log)，654 项通过，0 项失败，13 项条件跳过。跳过项为 7 项 macOS 回收站、2 项真实剪贴板、2 项 NanaZip、1 项 RAR 和 1 项跨卷移动。[双窗口 P0](../../out/verification/macos/offscreen-p0-speed.json) 13 项、[图标校验](../../out/verification/macos/icons-final.json)和[图表交互测试](../../out/verification/macos/performance/thumb-report-test.json)均通过。
4. [应用包验证](../../out/verification/macos/final-packaged.json)通过。原样本 48 张全部成功，4 种尺寸各抽一张与直接解码对比，RGB 通道平均绝对差为 0 至 1.47，量程 0 至 255。另有 48 张不同图案全部返回不同的 JPEG，逐张核对与原图的匹配、大小和时间。最后 3 个 PNG 各为 194,215 字节，正确返回两种内容和三个独立修改时间。[查看网格](../../out/verification/macos/final-finder-grid.png)
5. Windows x64 解包版使用已有 Electron 和本地依赖，未重编译原生依赖，未签名、安装或发布。旧版和中间版保留。未在 macOS、Linux 或其他硬件上测量。
