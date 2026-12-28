# Tabula 资源优化复测

2026 年 12 月 28 日，Windows 11 x64。优化前和优化后各两轮，随后用原软件包追加一轮相同操作作为环境复核。统计包括主进程及本实例各级子进程。

**连续操作平均 CPU 从 1.400% 降至 0.464%，独占内存平均减少 26.8 MiB。** 与同一时段复跑的旧版相比，优化版的平均 CPU 降低 38.5%，平均独占内存降低 12.4%。建议结合两组对照判断收益。单次的首屏耗时和峰值易受缓存、当时负载及采样边界影响。

[查看交互对比](../../out/verification/macos/performance/compare.html) · [下载分阶段 CSV](../../out/verification/macos/performance/comparison.csv) · [优化前记录](macos-ui-performance-2026-12-28.md) · [优化版 Windows 程序](../../release/optimized/win-unpacked/Tabula.exe)

## 启动约 121 秒时的子进程

对旧版、纯 Electron 空白窗口、优化版各做一次独立追踪。Windows 记录到的参数均包括 `--type=gpu-process --use-gl=disabled` 和显卡设备标识。Electron 的进程指标显示同一时间出现两个 GPU 进程，原进程 PID 在前后保持一致。临时进程由主进程直接创建，应用的 Node 子进程调用记录中没有对应 PID。

| 诊断 | 主进程 | 原 GPU | 临时 GPU | 创建时间 | 首次观察到已退出 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [旧版](../../out/verification/macos/performance/run4/children.jsonl) | 41100 | 56844 | 60840 | 120.297 秒 | 121.206 秒 |
| [空白窗口](../../out/verification/macos/performance/run5/children.jsonl) | 41228 | 36816 | 3924 | 120.347 秒 | 123.365 秒 |
| [优化版](../../out/verification/macos/performance/run8/children.jsonl) | 38444 | 20048 | 28312 | 120.303 秒 | 120.872 秒 |

这与 Electron 33.4.11 内置的 Chromium 130.0.6723.191 在 Windows 上延迟 120 秒查询 DirectX、Vulkan 等显卡能力的代码一致。Chromium 为该检测单独创建进程，并明确为其关闭 GL。诊断未单独区分其中每项查询耗时。保留正常硬件加速和运行时检测，不终止系统子进程。[Chromium 定时逻辑](https://github.com/chromium/chromium/blob/130.0.6723.191/content/browser/gpu/gpu_data_manager_impl_private.cc#L614-L720) · [检测进程的参数](https://github.com/chromium/chromium/blob/130.0.6723.191/content/browser/gpu/gpu_process_host.cc#L1202-L1215)

旧版原始两轮在约 121 秒采到额外进程，取样时的独占内存为 8.8 至 14.8 MiB。优化后操作更快，两轮分别在 120.94 和 120.63 秒结束。第二轮结束事件里仍有临时 GPU 进程，约一秒一次的有效性能样本均错过了它。**不能用静置末段的 CPU 降幅推断该检测被消除。** 高频诊断单独延长观察至 132 秒以上，不合并到正式对比。

## 相同场景的结果

| 连续操作指标 | 原两轮 | 新两轮 | 相对原两轮 | 旧版复核 | 相对复核 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 平均 CPU | 1.400% | 0.464% | 降低 66.9% | 0.754% | 降低 38.5% |
| CPU 峰值 | 6.69% | 1.87% | 降低 72.0% | 3.82% | 降低 51.0% |
| 平均独占内存 MiB | 178.9 | 152.1 | 降低 15.0% | 173.7 | 降低 12.4% |
| 独占内存峰值 MiB | 216.6 | 189.7 | 降低 12.4% | 217.2 | 降低 12.7% |
| 总工作集均值 MiB | 501.9 | 424.9 | 降低 15.3% | 500.6 | 降低 15.1% |
| 专用提交量均值 MiB | 379.5 | 312.1 | 降低 17.8% | 382.0 | 降低 18.3% |

| 阶段 | 平均 CPU 前 → 后 | 峰值 CPU 前 → 后 | 平均独占 MiB 前 → 后 | 最高独占 MiB 前 → 后 |
| --- | ---: | ---: | ---: | ---: |
| 启动 | 4.441% → 3.874% | 10.27% → 11.92% | 151.3 → 124.4 | 186.0 → 134.4 |
| 初始待机 | 0.161% → 0.153% | 1.87% → 0.79% | 161.4 → 126.4 | 162.6 → 136.9 |
| 目录浏览 | 2.154% → 0.586% | 4.56% → 1.65% | 160.2 → 136.7 | 167.2 → 189.3 |
| 网格与缩略图 | 0.799% → 0.405% | 2.56% → 1.27% | 176.2 → 151.4 | 216.6 → 189.7 |
| 递归搜索 | 0.846% → 0.429% | 2.63% → 1.87% | 183.0 → 156.0 | 186.9 → 160.6 |
| Markdown 预览 | 0.700% → 0.245% | 6.04% → 0.89% | 185.4 → 156.9 | 189.4 → 159.4 |
| 分屏滚动 | 2.117% → 0.602% | 6.69% → 1.63% | 190.8 → 160.6 | 193.7 → 163.2 |
| 连续操作 | 1.400% → 0.464% | 6.69% → 1.87% | 178.9 → 152.1 | 216.6 → 189.7 |
| 操作后静置 | 0.287% → 0.050% | 4.09% → 0.89% | 169.8 → 138.8 | 192.0 → 162.0 |
| 静置末 15 秒 | 0.438% → 0.017% | 4.09% → 0.10% | 157.8 → 134.0 | 173.0 → 134.4 |
| 整轮 | 1.044% → 0.418% | 10.27% → 11.92% | 171.9 → 142.6 | 216.6 → 189.7 |

- **启动 CPU 峰值上升**，原来是 10.27%，新版为 11.92%，旧版复核为 12.50%。首屏原为 4.04 和 4.13 秒，新版为 1.90 和 1.78 秒，旧版复核为 2.22 秒。独立诊断期间原版也曾在 2.16 秒加载，首屏变化不能全部归因于此次代码。
- 用旧版复核值作为参照时，目录浏览与分屏的平均 CPU 分别下降 40.8% 和 56.7%。递归搜索从 0.366% 增到 0.429%，峰值从 1.07% 增到 1.87%。网格的内存峰值从 181.1 MiB 增至 189.7 MiB。只有一次追加复核，无法据此确定波动是否稳定。
- 目录浏览的最高独占内存由 167.2 增至 189.3 MiB。第二轮的该样本跨越目录与网格的边界。网格于第 38.86 秒开始，主进程独占工作集从约 39 MiB 升至 88 MiB，两秒后回落至约 40 MiB。该轮连续操作最高为 189.7 MiB。
- 连续操作的两轮均值分别为 0.490% 和 0.438%，独占内存为 151.2 和 153.1 MiB。窗口无扩展时常驻进程从 5 个减少为 4 个。主进程、渲染器、GPU、网络服务仍运行。

## 变更与功能验证

| 范围 | 改动与检查 |
| --- | --- |
| 目录标签 | 目录列表只返回当前目录内带标签的项目。每次列表最多读取一次标签存储，旧请求会被丢弃。独立追踪中 16 次目录请求保持一致，逐项查询由 416 + 2,464 + 3,744 次降至 0 次。右键菜单仍可单独查询。实测了初始标签、网格、添加、移除与刷新。 |
| 文件列表 | 复用排序规则，减少重复复制。详情行和图标按变化更新，普通文件不创建缩略图加载任务。检验了目录排序、选择、预览和分屏。 |
| 缩略图 | 渲染端保留最近使用的 200 项，按路径及修改时间合并并发请求，避免每张图片触发全局更新。清空、淘汰和过期返回通过测试，前后都请求了 48 张图。 |
| 搜索和预览 | 首次打开时加载对应模块，Markdown 出现代码块时再加载语法高亮。包内真实窗口启动只请求入口脚本，带代码的 Markdown 显示高亮。首次打开相关功能需加载模块。 |
| 扩展 | 无扩展配置不创建宿主进程。首次安装启动宿主，已有扩展保持原启动流程。优化版在隔离配置中[首次安装](../../out/verification/macos/ext-first.json)内置于测试脚本的本地样例后创建一个宿主，[重启](../../out/verification/macos/ext-restart.json)后 onStartup 激活和命令返回均通过。 |

[优化前诊断](../../out/verification/macos/performance/run4/events.jsonl) · [优化后诊断](../../out/verification/macos/performance/run8/events.jsonl) · [空白对照](../../out/verification/macos/performance/run5/events.jsonl) · [应用实测记录](../../out/verification/macos/optimized.json) · [目录截图](../../out/verification/macos/optimized-finder-light.png) · [预览截图](../../out/verification/macos/optimized-preview.png)

## 口径与边界

- Windows 11 10.0.26300，i5-12600KF，16 个逻辑处理器，约 31.8 GiB 内存。项目自带 Electron 加载两版打包后的 app.asar。窗口隐藏，页面可见，GPU 合成开启，窗口 1280 × 820。两版均使用独立配置和空扩展目录，隔离真实剪贴板。
- 复用 2,000 个文件共 8,527,880 字节。根目录 416 项，载入后等待 2.7 秒，初始待机 22 秒。12 次目录切换并滚动，3 轮网格和详情互切，48 张缩略图，6 次递归搜索每次 304 项，5 次 Markdown 预览，3 次分屏滚动与合并，最后静置 35 秒。
- Windows 性能计数器采集周期约一秒。每个采样区间汇总进程树累计 CPU 时间增量，除以时间间隔和 16，按整机百分比显示。阶段交界按时间比例加权，峰值按区间过半归属。独占内存使用 WorkingSetPrivate，总工作集包括可能重复的共享页，专用提交量不等于驻留内存。短进程可能未被采到。
- [原版逐秒值](../../out/verification/macos/performance/measured.csv) 252 个有效样本，[新版逐秒值](../../out/verification/macos/performance/measured-opt.csv) 240 个，[旧版复核](../../out/verification/macos/performance/measured-check.csv) 122 个。核验了脚本只更换包路径和驱动文件名。新版汇总的常驻扩展进程断言改为检查空配置下未启动该进程，计算公式不变。
- [采样脚本](../../out/verification/macos/performance/optimized.ps1) · [场景脚本](../../out/verification/macos/performance/optimized.cjs) · [统计脚本](../../out/verification/macos/performance/summarize-opt.cjs) · [一致性核验](../../out/verification/macos/performance/verify.cjs) · [结构化结果](../../out/verification/macos/performance/comparison.json)
- [类型检查](../../out/verification/macos/typecheck-final.log)、[生产构建](../../out/verification/macos/build-opt2.log)、[图标检查](../../out/verification/macos/icons-opt.json)及 [P0 双窗口 13 项](../../out/verification/macos/offscreen-p0-opt.json) 均通过。构建保留已有的 command-dispatcher 分包提示。[完整默认回归](../../out/verification/macos/regression-opt.log) 共 637 通过、0 失败、13 条件跳过。跳过项包括 7 个 macOS 回收站、2 个真实剪贴板、2 个 NanaZip、1 个真实 RAR 和 1 个跨卷移动检查。
- 未签名的 Windows x64 解包版使用本机 Electron 和现有依赖，未重编译原生依赖、未安装或发布。原版保留在 release/macos-ui。结果仅适用于本机的短时固定场景，不代表前台持续操作、长期内存趋势或 macOS 实机表现。
