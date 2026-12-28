# Tabula 日常文件管理功能调研

2026 年 12 月 28 日 · Windows 11 · Tabula 0.1.0 · 基于当前工作区（HEAD 为 `3403c33`，含未提交修改）

**建议先补齐文件夹合并、深层搜索、逐项操作结果和 Windows 隐藏属性。** 这四项直接影响用户能否相信文件列表和操作结果。下一轮优先让用户回到刚才的位置、找到刚用过的文件、在两个目录间传输文件。

本次按日常使用 Windows、经常整理项目目录及图片素材的场景评估。优先级综合误操作后果、使用频率和替代步骤，是产品建议。没有用户行为统计或访谈数据。竞品依据官方资料，未安装竞品做性能排名。

> **后续验证**　01–04 已修复并完成 Windows 验收，见[逐项结果与完整回归记录](./daily-p0-acceptance-2026-12-28.md)。下文保留修复前的调研样本和现象。

## 一、四个可复现的问题

本次在独立目录里调用当前源码中的文件操作、任务队列、搜索和视图过滤函数。只使用新建样本，没有删除个人文件、清空回收站或改动系统设置。下列结果为模块级实测，未模拟点击完整界面。[本地验证脚本](../../out/verification/daily-features/daily-probes.cjs) · [原始输出](../../out/verification/daily-features/probe-mN0PtY/evidence.json)

### 01　同名文件夹应当能合并

**实测。** 源文件夹含 `new.txt` 和新版 `common.txt`，目标含 `keep.txt` 和旧版 `common.txt`。选择覆盖后，目标只保留源文件夹的两项，目标独有的 `keep.txt` 也从该目录消失。本次在同一进程内撤销成功，目标原有的两项都恢复了。[冲突界面](../../apps/renderer/src/components/ConflictDialog.tsx#L53)只给出跳过、重命名、覆盖和取消。[写入逻辑](../../apps/main/src/main/fs/operations.ts#L176)会先备份旧目标，再换入新目录。

**建议与验收。** 对文件夹明确区分“合并内容”和“整夹替换”。默认优先提供合并，预览会新增、替换和移除的数量。只对重名子项询问，对照时间、大小并支持保留两份、仅用较新版本、对同类冲突全部应用。上述案例合并后应有三项，取消或撤销不改变其他文件。遇到“文件与文件夹同名”单独确认。

[Finder 支持合并同名文件夹](https://support.apple.com/zh-cn/guide/mac-help/mh26885/mac)，[Directory Opus 的冲突对话框](https://docs.dopus.com/doku.php?id=file_operations%3Acopying_moving_and_deleting_files%3Athe_confirm_file_replace_dialog)可对照新旧文件并按规则批量处理。

### 02　搜索应交代实际覆盖范围

**实测。** 在同一个根目录下的第 5、6、7 层各放一个匹配文件。按[界面默认配置](../../apps/renderer/src/stores/file/search-slice.ts#L107)只找到第 5 层，单搜第 7 层的文件名得到 0 项，返回的 `truncated` 为 `false`。把测试深度改为 10 后三个都能找到。目前还有 500 条返回上限和 10 万个扫描条目预算。[递归实现](../../apps/main/src/main/fs/filesystem.ts#L269)在达到深度或子目录读取失败时不会完整告知用户漏查了哪些位置。

**建议与验收。** 保留快速搜索，提供“继续搜索所有子目录”。搜索栏明确显示根路径、深度、命中上限、跳过目录和中断状态。上述 3 项可全部找到，任何受限结果都应说明原因。超出 500 项能继续取回或明确提示范围，取消后旧结果不会覆盖新搜索。

### 03　批量操作应逐项报告，回收站读取失败应明确报错

**实测。** 对一个刚创建的测试文件和一个不存在的路径依次调用永久删除。第一项已删除，接口只返回 `ENOENT`，操作历史回调为 0 次。该结果对应[永久删除分支](../../apps/main/src/main/fs/operations.ts#L283)，普通移入回收站另有回滚逻辑。[Windows 回收站读取异常](../../apps/main/src/main/providers/trash/windows.ts#L74)在代码中会返回成功的空列表，未对真实回收站制造故障。

**建议与验收。** 分别列出成功、失败、跳过和未执行项，失败项要能定位、复制错误和单独重试。复现上述场景时应报告“已删除 1 项，失败 1 项”，时间线记录成功文件。回收站读取失败显示“无法读取”和重试按钮。与[此前评审 R06](./refactor-review-2026-12-28.md#L94)合并排期。

### 04　按 Windows 属性识别隐藏项

**实测。** 给 `secret.txt` 设置 Windows 隐藏属性，关闭“显示隐藏文件”后它仍出现在结果中，未设该属性的 `.dotfile` 反而被过滤。开启后两者都显示。[列表读取](../../apps/main/src/main/fs/filesystem.ts#L37)和[筛选规则](../../apps/renderer/src/stores/file/view-selectors.ts#L36)目前只按点前缀判断隐藏项。

**建议与验收。** Windows 默认遵守原生 Hidden 属性，系统保护项与点文件提供独立设置。用普通文件、点文件、隐藏文件、隐藏目录和带系统属性的样本验证。列表、侧栏目录树与搜索结果的显示策略保持一致，定位到隐藏文件时要明确提示。微软将 [Hidden 和 System 定义为不同的文件属性](https://learn.microsoft.com/en-us/windows/win32/fileio/file-attribute-constants)。

## 二、日常最值得新增的七项功能

> **后续验证**　05–11 已实现，见 [P1 逐项验收、性能采样及完整回归](./daily-p1-acceptance-2026-12-28.md)。下表保留实现前的障碍与原始验收标准。

| 顺序 | 当前使用障碍 | 建议功能与最低验收 | 对照依据 |
| --- | --- | --- | --- |
| 05 | [前进后退记录](../../apps/renderer/src/stores/layout-store.ts#L673)以路径为主，[切目录会清空选择](../../apps/renderer/src/stores/file-store.ts#L325)。[键盘导航](../../apps/renderer/src/features/file-list/FileList.tsx#L304)缺少直接键入定位。 | **返回原位置与快速定位**。在第 800 行进入子目录，返回时恢复该行和滚动位置。各标签独立。直接输入名称前缀跳转，支持中文输入法提交和可选拼音首字母，重命名时不抢输入。 | [Directory Opus 键入定位](https://docs.dopus.com/doku.php?id=basic_concepts%3Athe_lister%3Afind-as-you-type_field) |
| 06 | [右键收藏文件](../../apps/renderer/src/components/context-menu/menu-items.ts#L289)实际保存当前目录。[侧栏历史](../../apps/renderer/src/components/Sidebar.tsx#L349)记录访问目录。 | **最近文件与真正的文件收藏**。区分“收藏文件”和“收藏所在目录”。首页能打开、定位、取消固定，最近记录可关闭、清空。移除记录不删除文件。 | [Files 首页组件](https://files.community/docs/customize-settings/general)、[Windows 快速访问](https://support.microsoft.com/en-us/windows/experience/fileexplorer/file-explorer-in-windows) |
| 07 | [全局搜索](../../apps/renderer/src/features/search/GlobalSearch.tsx#L312)是浮层，结果以单项打开、定位为主。默认只从当前目录开始查找。 | **跨目录快搜与结果标签页**。可选当前目录、若干项目目录或索引范围。把结果保留在标签页，支持跨目录多选、复制路径、复制文件和批量打标签。返回后保留条件与位置。 | [Windows 索引范围](https://support.microsoft.com/en-us/windows/experience/performance-optimization/search-indexing-in-windows)、[Everything 索引](https://www.voidtools.com/support/everything/indexes/)、[Directory Opus 结果集合](https://docs.dopus.com/doku.php?id=basic_concepts%3Avirtual_file_system%3Afile_collections) |
| 08 | 已有分屏和拖放。[外部拖入默认复制，内部拖放默认移动](../../apps/renderer/src/features/file-list/FileList.tsx#L214)。[发送到](../../apps/renderer/src/components/context-menu/menu-items.ts#L265)仍需选择目录。 | **双栏直传**。文件夹可在另一栏打开，选中后可直接复制或移动到对侧，目标路径和操作类型在执行前可见。三栏以上明确选择目的地。仅浏览、取消或同目录操作不能改文件。 | [Files 双栏操作](https://files.community/docs/features/dual-pane) |
| 09 | [传输面板](../../apps/renderer/src/components/TransferPanel.tsx#L14)已有进度、速度、剩余时间、取消回滚和重试。[重试会重发整个请求](../../apps/main/src/main/fs/transfer-jobs.ts#L38)。 | **可暂停的任务队列**。暂停、继续、调整排队顺序、查看失败清单。断盘后明确回滚状态，仅在校验源和目标仍一致时继续。已回滚的整批任务须明确标注需要重新执行。 | [Directory Opus 错误清单和重试](https://docs.dopus.com/doku.php?id=file_operations%3Acopying_moving_and_deleting_files%3Acopy_queues%3Aunattended_operation) |
| 10 | [二次启动](../../apps/main/src/main/index.ts#L70)聚焦旧窗口，首次启动优先恢复会话。已有在系统资源管理器定位的反向入口。 | **从 Windows 直接进入 Tabula**。可选注册文件夹右键“在 Tabula 中打开”，外部传入文件路径时定位并选中。冷启动和已运行两种状态都要支持中文、空格及网络路径，卸载后移除菜单。 | [微软文件资源管理器菜单集成](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/integrate-packaged-app-with-file-explorer)。具体注册方式需匹配现有安装包。 |
| 11 | 已支持空格预览与上一张、下一张。当前[图片上限为 5 MiB](../../apps/renderer/src/features/preview/preview-formats.ts#L6)，[预览会整文件读取](../../apps/renderer/src/features/preview/PreviewPanel.tsx#L144)。 | **大图和素材浏览**。先显示受限尺寸预览，支持原尺寸、缩放、拖动和像素尺寸。20 MiB 图片可以快速查看，连续翻图可取消旧请求。用不同内容图片测首张、整屏耗时和进程树峰值。 | [Finder 视图](https://support.apple.com/zh-cn/guide/mac-help/mchle9f0a1b2/mac)、[PowerToys Peek](https://learn.microsoft.com/en-us/windows/powertoys/peek) |

## 三、按工作场景选配的六项增强

> **后续验证**　12–17 已实现，见 [P2 逐项验收、环境边界与完整回归](./daily-p2-acceptance-2026-12-28.md)。下表保留实施前的调研记录和原始验收标准。

| 顺序 | 建议与已有基础 | 最低验收 |
| --- | --- | --- |
| 12 | **标签检索和智能文件夹**。已有[文件标签](../../apps/renderer/src/components/context-menu/menu-items.ts#L318)和[保存搜索条件](../../apps/renderer/src/features/search/GlobalSearch.tsx#L161)。参考 [Files 标签检索](https://files.community/docs/features/tags) 和 [Finder 智能文件夹](https://support.apple.com/zh-cn/guide/mac-help/mchlp2804/27/mac/27)。 | 侧栏固定“待审核”标签，跨目录列出所有匹配文件。可保存“近 7 天的 PNG”，重新打开自动刷新。删除虚拟集合不会删除源文件。 |
| 13 | **命名工作区**。已有[多窗口恢复](../../apps/main/src/main/index.ts#L105)，增加多套可随时切换的标签和窗格组合。参考 [Directory Opus 标签组](https://docs.dopus.com/doku.php?id=basic_concepts%3Athe_lister%3Atabs%3Atab_groups)。 | 保存“开发”“美术验收”两套布局，切换时可另开窗口。缺失路径只影响对应标签。 |
| 14 | **左右目录比较与增量复制**。参考 [Directory Opus 先比较再同步](https://docs.dopus.com/doku.php?id=file_operations%3Acopying_moving_and_deleting_files%3Acopying_updated_files%3Asynchronize)。 | 展示仅左侧、仅右侧、较新、内容不同。支持排除临时目录、单向预演，默认不删除目标独有项。 |
| 15 | **压缩包内浏览和选取解压**。已有 ZIP、TAR、TGZ 和部分 RAR 处理。[7z 仍需交给外部应用](../../apps/renderer/src/features/preview/views/ArchiveView.tsx#L119)。参考 [7-Zip 支持格式](https://www.7-zip.org/)。 | 查看 7z 内目录并仅提取选中项。中文名、密码错误、同名冲突和取消必须给出准确结果。 |
| 16 | **重复文件清理**。[现有工具](../../apps/renderer/src/features/tools/FileToolsDialog.tsx#L79)能找出重复组并定位文件。 | 支持指定优先保留的目录，预览待处理列表和预计释放空间。每组至少保留一份，执行前复查文件变化，默认移入回收站。 |
| 17 | **云盘和网络位置**。已有 [SMB/NFS 映射](../../apps/main/src/main/services/network.ts#L18)。可参考 [Files 云盘入口](https://files.community/docs/features/cloud-drives)。 | 识别已安装客户端的同步目录，区分本地和仅在线文件。只滚动列表不触发整批下载，离线目录可独立取消或重新连接。 |

## 四、实施次序与验证边界

1. **先处理 01–04**。先让冲突、搜索和删除反馈可信，再扩大批量操作的范围。01 可以先交付“整夹替换会移除哪些文件”的预览和明确确认，再实现逐项合并。
2. **优先交付 05、06、08**。这三项能直接减少日常找位置、重找文件和反复选择目标目录的步骤。若主要用途是整理图片，把 11 提到同一轮。
3. **再做 07、09、10**。先评估复用已有系统索引与按需扫描。新索引或后台服务需要单独验证启动 CPU、空闲内存和退出行为。不要默认要求用户额外安装搜索服务。
4. **按使用反馈选 12–17**。以项目交付为主优先 13、14，以素材整理为主优先 12、16。无需把每项都放上主工具栏。

已有能力无需重新立项。除上述基础外，当前工作区还包含[按目录记住视图及列设置](../../apps/bridge/src/types.ts#L415)、[目录变化监听](../../apps/renderer/src/features/panes/PaneView.tsx#L69)、[Windows 文件剪贴板](../../apps/main/src/main/ipc/index.ts#L213)、[全文搜索与重复扫描](../../apps/main/src/main/services/scanner.ts#L42)、[终端入口](../../apps/renderer/src/components/Toolbar.tsx#L174)。README 和旧路线图部分状态已落后于代码。存在实现不等同于完成外部环境验收，本轮没有实测真实系统剪贴板、第三方拖放、网络服务器、云盘或安装程序。

**性能验收使用两类样本。** [项目上一轮性能记录](./thumbnail-speed-2026-12-28.md#L35)中，48 张图片只有 4 种内容时，新增 33 张平均从 534.5 ms 降到 100.5 ms。[48 种不同内容的对照组](./thumbnail-speed-2026-12-28.md#L48)却从 480 ms 增至 629 ms。后续大图和搜索验收应保留两组测试，记录首次可见、整屏可用、取消后的资源释放和分阶段内存峰值。这里引用既有测试结果，本次没有重新跑性能基准。
