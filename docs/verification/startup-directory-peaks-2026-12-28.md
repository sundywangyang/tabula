# Tabula 启动 CPU 和目录内存峰值复测

2026 年 12 月 28 日 · Windows 11 x64 · Electron 33.4.11

同一台机器上重新跑上一版和新版，各两轮。**启动 CPU 最高样本下降 0.56 个百分点，目录浏览独占内存最高样本下降 8.5 MiB。** 两轮间存在波动。更明确的改善是首屏等待缩短，以及网格切换时主进程集中解码原图的内存突增显著缩小。

[交互对比与高频曲线](../../out/verification/macos/performance/peaks.html) · [分阶段 CSV](../../out/verification/macos/performance/peaks-comparison.csv) · [逐轮读数](../../out/verification/macos/performance/peaks-runs.csv) · [上一版报告](performance-optimization-2026-12-28.md) · [新版 Windows 程序](../../release/peaks/win-unpacked/Tabula.exe)

## 正式结果

| 指标 | 上次记录 | 同日复跑上一版 | 新版 | 新版相对同日复跑 |
| --- | ---: | ---: | ---: | ---: |
| 启动 CPU 峰值 | 11.92% | 12.10% | 11.54% | 降 0.56 个百分点 |
| 前 5 秒平均 CPU | 3.524% | 3.366% | 3.164% | 降 0.202 个百分点 |
| 首屏平均用时 | 1.837 秒 | 1.656 秒 | 0.856 秒 | 缩短 48.3% |
| 启动独占内存峰值 | 134.4 MiB | 156.5 MiB | 115.8 MiB | 少 40.7 MiB |
| 目录浏览独占内存峰值 | 189.3 MiB | 146.8 MiB | 138.3 MiB | 少 8.5 MiB |
| 网格独占内存峰值 | 189.7 MiB | 157.9 MiB | 149.7 MiB | 少 8.2 MiB |
| 连续操作独占内存峰值 | 189.7 MiB | 168.3 MiB | 161.2 MiB | 少 7.1 MiB |
| 连续操作平均 CPU | 0.464% | 0.428% | 0.454% | 增 0.026 个百分点 |
| 连续操作平均独占内存 | 152.1 MiB | 147.2 MiB | 148.7 MiB | 多 1.5 MiB |
| 整轮平均 CPU | 0.418% | 0.402% | 0.402% | 持平 |

每轮 CPU 峰值均出现在第一个采样区间。上一版同日复跑分别为 10.77%、12.10%，新版为 11.10%、11.54%。取两轮最大值计算降幅为 4.6%，样本范围有重叠。目录浏览的每轮最高值也有重叠，不宜把一次最大值的差距当作稳定收益。

| 轮次 | 有效样本 | 首屏 | 启动 CPU 峰值 | 目录浏览峰值 | 网格峰值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 上次记录 run6 | 120 | 1899 毫秒 | 11.92% | 145.7 MiB | 154.1 MiB |
| 上次记录 run7 | 120 | 1775 毫秒 | 11.82% | 189.3 MiB | 189.7 MiB |
| 同日复跑 run11 | 120 | 1632 毫秒 | 10.77% | 146.8 MiB | 157.9 MiB |
| 同日复跑 run12 | 120 | 1680 毫秒 | 12.10% | 128.8 MiB | 139.5 MiB |
| 新版 run14 | 119 | 921 毫秒 | 11.10% | 130.6 MiB | 148.9 MiB |
| 新版 run15 | 119 | 791 毫秒 | 11.54% | 138.3 MiB | 149.7 MiB |

## 启动阶段

- [旧版追踪](../../out/verification/macos/performance/run10/high.jsonl)中，启动屏和主窗口分别在 627、681 毫秒就绪。启动屏只早了 54 毫秒，却占用独立渲染进程。约 1.2 秒时该进程已累计消耗约 256 毫秒处理器时间。新版配置载入后等待 900 毫秒才考虑创建启动屏，主窗口就绪即取消。慢启动仍显示进度并保留 5 秒超时。两次新版追踪均只创建主窗口。
- Windows 盘符枚举原来同步阻塞了主进程约 905 毫秒，首个目录请求在 1,700 毫秒才返回。改成无窗口异步执行，相同时间多个窗口共用一次扫描。新版诊断中首个目录在 713 毫秒返回，盘符扫描在 1,319 毫秒完成。实际检查返回 4 个盘符。
- 原统计窗口从进程启动到首屏后 2.7 秒。因首屏更快，窗口合计从 8.7 秒变为 7.1 秒，该窗口内的平均 CPU 从 3.820% 升至 4.426%。[固定时段复核](../../out/verification/macos/performance/peaks-fixed.json)中，启动前 3、5、10 秒的平均 CPU 分别由 5.474%、3.366%、1.713% 降到 5.193%、3.164%、1.592%。启动 CPU 峰值仍高于更早版本的 10.27%。

## 目录与网格切换

上次 run7 在 38.86 秒切换到网格。约 39.1 秒采到 189.3 MiB，这个区间的大部分时间仍属于目录浏览，沿用原统计规则就会归入目录。若按采样终点分类，run7 的纯浏览峰值为 139.9 MiB。同日复跑和新版按终点统计的最高值分别为 139.9 和 135.6 MiB。

[独立高频追踪](../../out/verification/macos/performance/peaks-traces.csv)覆盖相同启动、12 次目录切换和 3 轮网格操作。以下数值只取首次切到网格前 0.5 秒至之后 2.1 秒。约每 40 毫秒记录一次，另在 IPC 请求和返回时记录。这里用主进程 RSS 的最低值到最高值描述波动，含共享页，和上面的整棵 Electron 进程树独占工作集口径不同。

| 追踪 | 主进程最低 RSS | 最高 RSS | 波动范围 | 33 张缩略图耗时 |
| --- | ---: | ---: | ---: | ---: |
| [前一版](../../out/verification/macos/performance/run10/high.jsonl) | 114.03 MiB | 158.76 MiB | 44.73 MiB | 133 毫秒 |
| [新版首次追踪](../../out/verification/macos/performance/run13/high.jsonl) | 118.50 MiB | 120.85 MiB | 2.34 MiB | 560 毫秒 |
| [新版再次追踪](../../out/verification/macos/performance/run16/high.jsonl) | 117.86 MiB | 119.07 MiB | 1.21 MiB | 148 毫秒 |

目录浏览阶段没有新增缩略图请求，进入网格后集中生成 33 张。按样本尺寸估算，全尺寸 RGBA 像素合计 46.5 MiB。前一版主进程 RSS 波动 44.73 MiB，同时 JavaScript 堆峰值仅 14.79 MiB，结合原来先解码后缩放的实现，定位到原图解码。此次改为读取 PNG 或 JPEG 的有限头部以保留原始尺寸，再对长边超过 128 像素的图片使用 [Electron 的系统缩略图接口](https://www.electronjs.org/docs/latest/api/native-image#nativeimagecreatethumbnailfrompathpath-size-macos-windows)。Windows 版调用[系统缩略图缓存](https://github.com/electron/electron/blob/v33.4.11/shell/common/api/electron_api_native_image_win.cc#L44-L64)。元数据不完整、系统无法返回图像或不支持的格式仍走原解码路径。

首次追踪这批缩略图比原来慢 427 毫秒，再次追踪慢 15 毫秒。每轮使用独立应用配置，Windows 的共享缩略图缓存未清空，未直接观测缓存命中率。不能把耗时差异全部归因于缓存。目录文件属性查询也限制为最多 32 个并发，同样保留原顺序及文件消失的容错逻辑。

## 复现与验收

- Windows 11 10.0.26300，i5-12600KF，16 个逻辑处理器，约 31.8 GiB RAM。使用同一份 2,000 个文件共 8,527,880 字节，启动项目自带 Electron 加载各版本的 app.asar。1280 × 820，隐藏窗口、页面可见、正常 GPU 合成。无扩展，剪贴板及删除操作隔离。
- 根目录 416 项，首屏后等待 2.7 秒，再待机 22 秒。12 次目录切换并滚动、3 轮网格与详情切换、48 张缩略图、6 次递归搜索每次 304 项、5 次 Markdown 预览、3 次分屏滚动及合并、最后静置 35 秒。正式轮次均完整通过。
- 同原方案，按约 1 秒的 Windows 性能计数器采样聚合该实例的 Electron 进程。CPU 时间增量除以区间和 16，分段平均按时间加权，峰值按区间主要归属计算，不包括独立 PowerShell 盘符查询进程和可能的系统缓存服务。结果仅代表此机器的短时场景。此次未调整 GPU 策略。新版两轮均在约 119.8 秒结束，未用末段数据判断约 121 秒的 GPU 检测是否发生。
- [旧版逐秒数据](../../out/verification/macos/performance/peaks-before.csv) · [新版逐秒数据](../../out/verification/macos/performance/peaks-after.csv) · [一秒采样](../../out/verification/macos/performance/peaks.ps1) · [操作脚本](../../out/verification/macos/performance/peaks.cjs) · [高频追踪](../../out/verification/macos/performance/peaks-after.cjs) · [统计与核对](../../out/verification/macos/performance/verify-peaks.cjs) · [固定时段脚本](../../out/verification/macos/performance/startup-time.cjs)
- [生产构建](../../out/verification/macos/build-peaks.log)与[类型检查](../../out/verification/macos/typecheck-peaks-final.log)通过，保留原 command-dispatcher 分包提示。[完整回归](../../out/verification/macos/regression-peaks.log) 648 项通过、0 失败、13 项条件跳过，包括 7 项 macOS 回收站、2 项真实剪贴板、2 项 NanaZip、1 项 RAR、1 项跨卷移动。[双窗口 P0](../../out/verification/macos/offscreen-p0-peaks.json) 13 项通过。
- [包内验证](../../out/verification/macos/peaks-packaged.json)通过，包括盘符容量、标签刷新、搜索与预览的按需加载、48 张图的源尺寸和返回尺寸。对四种尺寸各抽一张与原解码器比较，单个 RGB 通道的平均绝对差为 0 至 1.47（范围 0 至 255）。[图标检查](../../out/verification/macos/icons-peaks.json)通过。[图表交互检查](../../out/verification/macos/performance/peaks-report-test.json)通过。
- Windows x64 解包版使用本地依赖和现有 Electron，未重编译原生依赖、签名、安装或发布。保留之前两个版本。未在 macOS 或 Linux 实机进行性能测试。
