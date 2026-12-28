# Tabula 日常文件管理 P1 验收

2026 年 12 月 28 日 · Windows 11 x64 · Electron 33.4.11 · Tabula 0.1.0

[调研文档](./daily-file-manager-gaps-2026-12-28.md)第二组 05–11 已实现。实测使用项目内独立目录、独立配置及隐藏窗口。涉及系统注册表、网络共享和系统剪贴板的部分使用隔离替身，具体边界见下表。保留 P0 和此前构建。

## 逐项结果

| 编号与入口 | 核对的行为和实际结果 | 证据 |
| --- | --- | --- |
| 05　列表返回和键入定位 | 在 826 个目录中从第 800 行进入子目录，返回后仍选中原行，滚动位置前后均为 25,440 px。切换标签后各自恢复。名称前缀、中文组合提交事件和可选拼音首字母均能定位，重命名框保持输入焦点。 | [导航记录](../../out/verification/daily-p1/offscreen-nav.json) · [返回画面](../../out/verification/daily-p1/p1-return.png) |
| 06　右键「编辑」及侧栏「首页」 | 分开验证「收藏文件」和「收藏所在目录」。在首页打开、定位、取消固定和移除最近记录，清空并关闭记录后重新打开文件，最近列表仍为空，原文件内容保持不变。外部打开由测试桩接收。 | [首页](../../out/verification/daily-p1/p1-home.png) · [操作断言](../../out/verification/daily-p1/nav.cjs) |
| 07　全局搜索的范围与结果标签 | 验证当前目录、两个项目目录和按需索引。项目合计 57 项，新建文件后更新索引变为 58 项。跨目录选中两项并复制路径、复制文件、打标签，在空目录实际粘贴并核对每个文件内容及源文件。切换标签及定位后返回，保留原条件、两项选择及 540 px 的滚动位置。 | [范围](../../out/verification/daily-p1/p1-multi.png) · [结果页](../../out/verification/daily-p1/p1-results.png) · [验证记录](../../out/verification/daily-p1/offscreen-search.json) |
| 08　右键「在另一栏打开」「复制到另一栏」「移动到另一栏」 | 操作前显示类型与目标路径。双栏打开、取消、实际复制和移动均验证到磁盘。三栏场景需要主动选择目的地，同目录按钮不可用。只浏览、取消和同目录没有写入。 | [确认面板](../../out/verification/daily-p1/p1-across.png) · [三栏选择](../../out/verification/daily-p1/p1-choose.png) · [断言结果](../../out/verification/daily-p1/offscreen-across.json) |
| 09　状态栏「文件任务」 | 15 MiB 复制暂停后调整两个排队项，校验后继续，字节一致。两项缺失源均列入失败清单。暂停时外部修改源或目标会拦截继续及不安全的重试。整批已回滚显示需重新执行。临时文件写完后、第一项提交后分别移走目标目录模拟断盘，两种场景均报告回滚未完成，禁止直接重试。 | [队列](../../out/verification/daily-p1/p1-queue.png) · [失败清单](../../out/verification/daily-p1/p1-failure.png) · [传输记录](../../out/verification/daily-p1/offscreen-queue.json) · [故障注入测试](../../apps/main/src/main/fs/__tests__/daily-p1.test.ts) |
| 10　设置 → 操作 → 在 Tabula 中打开 | 由用户选择是否把菜单加入文件夹及目录空白处。冷启动与第二个真实 Electron 进程转交带中文和空格的文件路径，均选中正确文件。另用本地文件适配器验证 UNC 路径冷、热启动及共享根面包屑。注册、关闭和卸载两项菜单在内存中验证，NSIS 卸载脚本编译成功。 | [第二进程](../../out/verification/daily-p1/offscreen-relay.json) · [UNC 记录](../../out/verification/daily-p1/offscreen-unc.json) · [共享路径画面](../../out/verification/daily-p1/p1-unc.png) · [卸载钩子](../../build-assets/tabula-menu.nsh) |
| 11　选图后按空格 | 先显示长边不超过 1280 px 的快速预览，显示原始尺寸 3000 × 2400 px。按原尺寸读取后验证 100%、125% 和拖动 110 px。连翻两张显示最后一张。另行延迟中间图解码，使下一次请求在前一次完成前到达，确认旧请求被取消。 | [快速预览](../../out/verification/daily-p1/p1-scaled.png) · [原图拖动](../../out/verification/daily-p1/p1-original.png) · [取消记录](../../out/verification/daily-p1/offscreen-cancel.json) |

### 范围和边界

- “拼音首字母定位”可在设置的文件列表选项中打开。中文输入用组合结束事件验证，未操作实体输入法。
- 搜索范围最多 32 个根目录，单次最多扫描 10 万项。索引按窗口在内存中按需保存目录清单，匹配时仍读取元数据，新增或改名后可手动更新。结果标签保留当前窗口内的快照，重启需重新搜索。没有安装独立索引服务。
- 继续传输会比较源、目标的文件树元数据和父目录身份，未逐字节校验整个目录。断盘通过隔离目录移走模拟，未拔除实体磁盘。已完整回滚的任务从头执行。
- 未实际安装或卸载，也未写入当前用户菜单、连接真实 SMB、启动关联应用或改写系统剪贴板。菜单测试通过注入注册表执行器并重放卸载脚本中的两条删除指令，另验证更新时的保护条件。网络路径替身只验证传参、定位、选中与界面路径。剪贴板接口使用隔离数据，文件读写和粘贴使用真实测试文件。
- 原图读取设有 128 MiB 和已知尺寸 1 亿像素上限。已进入系统原生缩略图解码的工作可能继续到返回，应用丢弃其结果，并跳过排队中过期的请求。大图实测对象为 PNG。

## 大图和性能

[3 张 PNG](../../out/verification/daily-p1/offscreen-grid.json)内容各不相同，每张 21,605,758 字节（20.60 MiB），分辨率均为 3000 × 2400。隐藏窗口每 75 ms 采集一次 Electron 进程的私有内存总量。

| 实际场景 | 首张可见 | 整屏或后续操作 | 私有内存采样峰值 |
| --- | ---: | --- | ---: |
| 从另一目录打开[三张大图的网格](../../out/verification/daily-p1/p1-grid.png) | 165 ms | 165 ms 三张均解码完成，同一次轮询检测到 | 268.70 MiB |
| [对第一张按空格](../../out/verification/daily-p1/offscreen-image.json)，再看原图、缩放、拖动、连翻、关闭 | 311 ms | 首次仅传输 381,123 字节，原尺寸才传输 21,605,758 字节。关闭后约 1.2 秒为 267.65 MiB | 374.01 MiB |

### 两组 48 张图的对照

用本地 Electron 加载 Windows 包中的 app.asar，独立配置、隐藏窗口 1280 × 820。每组运行一次，根目录 416 项。先用详情页查看，切换 3 次标签后进网格，再搜索 6 次、中断 1 次、预览 5 次、分屏合并 3 次。详情页已请求前 15 张，切换网格再请求 33 张。两组均成功返回 48 张，分别用内容哈希确认有 4 种和 48 种图片。

| 同一流程的指标 | 48 张，4 种内容 | 48 张，48 种内容 |
| --- | ---: | ---: |
| 从点网格到首张可见 | 40 ms | 83 ms |
| 首屏 25 张全部解码可见 | 94 ms | 311 ms |
| 从点网格到新增 33 张全部返回 | 191 ms | 694 ms |
| 新增请求从最早发出到最后返回 | 175 ms | 675 ms |
| 6 次搜索主进程平均耗时，每次 304 项 | 84.5 ms | 189.3 ms |
| 收到取消到搜索返回中断 | 1 ms | 2 ms |
| 取消约 1 秒后的进程私有内存 | 350.19 MiB | 385.69 MiB |

每 100 ms 通过 Electron 的 getAppMetrics 采集进程树私有内存，单位 MiB。界面通过约 50 ms 的轮询判断图片进入视口且解码完成。内存采样会漏掉短峰，单次计时受系统缓存和机器负载影响，不能据此推断稳定提升。中断终止了扫描，进程私有内存没有立即回落到启动水平。

| 峰值阶段 | 启动 | 空闲 | 切目录 | 网格 | 搜索 | 中断 | 预览 | 分屏 | 恢复期 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 种内容 | 275.58 | 276.62 | 292.25 | 315.27 | 350.47 | 351.63 | 354.22 | 368.77 | 369.06 |
| 48 种内容 | 279.02 | 283.15 | 302.54 | 330.51 | 384.91 | 385.75 | 388.68 | 400.30 | 400.38 |

[统计结果](../../out/verification/daily-p1/packaged-check.json) · [测试脚本](../../out/verification/macos/performance/daily-p1.cjs) · [4 种内容原始记录](../../out/verification/macos/performance/p1-samples-l0oOJS/events.jsonl) · [48 种内容原始记录](../../out/verification/macos/performance/p1-different-Pp6ovo/events.jsonl)

### 索引开销与退出

另用不同内容组做一次[打包版索引测试](../../out/verification/daily-p1/index-check.json)。冷启动至列表就绪后约 700 ms，采集到的 Electron 各进程累计 CPU 时间为 5.837 CPU 秒，包含多核运行时间。启动后 3 秒空闲私有内存峰值 280.35 MiB。索引首次查询后保持结果页 3 秒为 310.69 MiB，包含索引和搜索界面。切回普通搜索并关闭结果后约 2 秒仍为 324.61 MiB，不能认为缓存释放会立即归还全部内存。

| 查询方式 | 目录读取次数 | 命中 | 主进程耗时 |
| --- | ---: | ---: | ---: |
| 首次索引，sample-00 | 17 | 304 | 171 ms |
| 复用索引，sample-01 | 0 | 304 | 241 ms |
| 切回当前目录，sample-01 | 17 | 304 | 225 ms |

缓存减少了重复目录枚举，本次复用时的总耗时仍高于普通搜索。未增加常驻索引进程。正常退出后核对主进程、GPU、网络服务和渲染进程的 PID，[4 个均已结束](../../out/verification/daily-p1/exit.log)。[原始采样](../../out/verification/macos/performance/p1-index-different-embvyi/events.jsonl)

## 回归和交付

| 检查 | 结果 |
| --- | --- |
| [类型检查](../../out/verification/daily-p1/typecheck.log)与[生产构建](../../out/verification/daily-p1/build.log) | pnpm run typecheck、pnpm run build 均退出 0 |
| [定向测试](../../out/verification/daily-p1/focused.log) | 15 个文件，167 通过，0 失败，1 条件跳过 |
| [独立窗口检查](../../out/verification/daily-p1/acceptance.json) | 9 组、21 个检查点全部通过，包含真实文件操作、受控故障、跨进程和路径转交 |
| [完整回归](../../out/verification/daily-p1/regression.log) | pnpm run test --reporter=verbose 退出 0，74.56 秒。97 个文件中 95 通过、2 跳过。710 项中 697 通过、0 失败、13 条件跳过 |
| Windows x64 | [免安装程序](../../release/daily-p1/win-unpacked/Tabula.exe)需保留同目录资源。[NSIS 安装包](../../release/daily-p1-setup/Tabula-0.1.0-Setup.exe)未签名，未安装、未发布。包内 26 个 JS、MJS、CSS 和 HTML 文件与生产构建逐字节一致，安装包 SHA-512 与生成清单一致。[校验记录](../../out/verification/daily-p1/package-check.json) · [构建日志](../../out/verification/daily-p1/setup.log) |

默认回归跳过 7 项 macOS 回收站、2 项真实 Windows 剪贴板、2 项 NanaZip、1 项真实 RAR 和 1 项跨卷移动。未指定跨卷测试根目录或提供外部样本，也未启用会改写系统剪贴板的手工测试。定向和完整回归有重叠，数量不累加。
