# Tabula 日常文件管理 P0 验收

2026 年 12 月 28 日 · Windows x64 · Electron 33.4.11

[调研文档的 01–04 项](./daily-file-manager-gaps-2026-12-28.md)已完成修复。**完整回归 678 项通过，0 项失败，13 项条件跳过**。另有 12 个隐藏窗口检查点全部通过。

[Windows 测试版](../../release/daily-p0/win-unpacked/Tabula.exe) · [界面验收记录](../../out/verification/daily-features/offscreen-daily.json) · [回归日志](../../out/verification/daily-features/regression.log)

## 逐项验收

### 01　合并同名文件夹

- [x] 将含 `new.txt`、新版 `common.txt` 的 Project 复制到含 `keep.txt`、旧版 `common.txt` 的同名目录。[预览](../../out/verification/daily-features/daily-merge.png)以合并为主按钮，显示新增 1、待确认替换 1、移除 0。整夹替换显示新增 1、替换 1、移除 1。数量按文件和空目录统计，冲突计数假定选择替换。
- [x] 选合并后只询问 `common.txt`。[对照界面](../../out/verification/daily-features/daily-compare.png)展示两侧路径、字节数与修改时间。仅用较新版本后，目标恰有 `common.txt`、`keep.txt`、`new.txt` 三项，新内容正确。撤销后只剩原来的两项，旧内容恢复。
- [x] 在子项确认时取消，目标仍为原两项。真实队列分别执行复制和移动，合并后修改目标独有项，再撤销与重做，独有项的新内容保留。移动只移除已腾空的来源目录，撤销会恢复来源。
- [x] 保留两份会避开已有副本名。仅用较新版本遇到相同时间会跳过。同类规则仅用于普通文件，文件与目录同名、链接需另行确认。预览后目录发生变化会中止整夹替换，保护新写入的内容。

[主进程与真实目录测试](../../apps/main/src/main/fs/__tests__/daily-p0.test.ts) · [冲突规则与取消测试](../../apps/renderer/src/stores/__tests__/daily-p0.test.ts)

### 02　搜索覆盖范围

- [x] 在相同根目录的第 5、6、7 层各放一个匹配文件。[快速搜索](../../out/verification/daily-features/daily-depth.png)仅命中第 5 层，并提示深度限制。单搜第 7 层文件时返回 0 项且标明范围受限。点击[继续搜索所有子目录](../../out/verification/daily-features/daily-all.png)后命中全部 3 项。
- [x] 界面展示根路径、深度、命中上限、扫描预算和跳过原因，可展开查看前 20 个跳过位置。模拟子目录拒绝访问，仍返回其他两项并准确标明未读取路径。
- [x] 501 项样本首次显示 500 项和上限提示，扩大上限后返回 501 项。全深度仍限制单次扫描 10 万条、最多返回 1 万项，不沿链接进入其他目录。
- [x] 中断会停止主进程扫描。模拟旧请求在新请求完成后才返回，界面只保留新结果。打包版实测中断见下表。

### 03　逐项删除结果与回收站错误

- [x] 两个样本文件通过确认后，在实际删除前使第二项缺失。[结果窗口](../../out/verification/daily-features/daily-deletion.png)显示“已删除 1 项，失败 1 项”。磁盘与活动记录均只反映首项成功。复制错误包含失败路径。重新创建失败项、点击单独重试、定位并再次确认，第二次请求只包含该项。
- [x] 另测“有效、重复、缺失、后续有效”四项，得到成功、跳过、失败、未执行。父目录和其子项不会重复执行。移到回收站中途失败时，恢复成功的原路径单独标明已回滚。
- [x] Windows 枚举超时、非零退出、损坏 JSON、错误结构和空输出均返回失败。合法空数组才显示为空。[模拟读取失败](../../out/verification/daily-features/daily-trash.png)显示“无法读取回收站”及“重试”，重试后成功进入空列表。Linux 恢复路径已补同名保护，文件和目录同名拦截均在隔离样本上验证。

[回收站故障用例](../../apps/main/src/main/providers/trash/__tests__/daily-p0.test.ts) · [应用界面脚本](../../out/verification/daily-features/acceptance.cjs)

### 04　Windows 文件属性

- [x] 使用 `attrib.exe` 在临时目录设置 Hidden、System 及二者组合，同时保留普通文件、点文件和隐藏子目录。通过 [fswin 3.25.1108](https://www.npmjs.com/package/fswin/v/3.25.1108) 在进程内读取原生属性。默认只显示普通样本，开启隐藏开关不会一并显示点文件或系统项，同时具有两个属性的项需两个开关都打开。
- [x] [设置界面](../../out/verification/daily-features/daily-visibility.png)的三个开关可独立修改并写入隔离配置。隐藏目录在列表与侧栏树同步显示或隐藏，搜索也会跳过隐藏目录下的内容。界面样本搜索 `file` 从默认 1 项变为全部开启后的 5 项。
- [x] 定位隐藏项目时显示提示，按目标属性在本次会话中显示对应类别。定位纯点文件不会开启 Hidden 或 System。关闭显示设置后清除旧选择，防止误删不可见项目。

## 打包版补充检查

每组使用一份全新目录及配置，加载本次 Windows 测试版的 `app.asar`。每组共生成 48 张缩略图，完成 6 次搜索、1 次主动中断、5 次 Markdown 预览与 3 次分屏操作。两组 12 次常规搜索均命中 304 项。

| 样本 | 首张网格缩略图出现 | 网格新增 33 张全部返回 | 单次搜索耗时 | 收到中断至扫描返回 | 搜索阶段私有内存峰值 | 中断约 1 秒后 |
|---|---:|---:|---:|---:|---:|---:|
| 48 张，4 种内容 | 20 ms | 172 ms | 46–94 ms | 1 ms | 356.22 MiB | 355.01 MiB |
| 48 张，48 种内容 | 18 ms | 631 ms | 49–107 ms | 1 ms | 361.63 MiB | 363.08 MiB |

首张以切换网格后首次检测到缩略图元素为准，整批以末个新增请求返回为准。两组各运行一次，使用缩短等待的流程。内存为每 100 ms 汇总 Electron 进程树的 `privateBytes`，属于私有提交量。中断后扫描已结束，约 1 秒内私有提交量没有明显回落。本次样本无法判断长期内存趋势，也不宜直接与上一轮工作集数据比较。

[分阶段结果](../../out/verification/daily-features/packaged-check.json) · [重复内容原始记录](../../out/verification/macos/performance/p0-samples-nTvNd5/events.jsonl) · [不同内容原始记录](../../out/verification/macos/performance/p0-different-tKkmK4/events.jsonl)

## 回归与边界

| 检查 | 实测结果 |
|---|---|
| [定向测试](../../out/verification/daily-features/focused.log) | 9 个测试文件，93 项通过，已包含在完整回归中 |
| [类型检查](../../out/verification/daily-features/typecheck.log) 与 [生产构建](../../out/verification/daily-features/build.log) | `pnpm run typecheck` 和 `pnpm run build` 均退出 0 |
| [Windows x64 打包](../../out/verification/macos/package-daily-p0.log) | 已生成本地未签名测试版，包含原生属性模块，未安装或发布 |
| [完整默认套件](../../out/verification/daily-features/regression.log) | `pnpm run test --reporter=verbose` 退出 0，用时 36.20 秒。95 个文件中 93 个通过，2 个条件跳过。691 项中 678 项通过、13 项跳过 |

[首次回归](../../out/verification/daily-features/regression-initial.log)有 1 项失败。旧测试模拟目标存在，却在读取属性时返回不存在。现已分别覆盖“同名项目可读取”和“比较前目标消失”，后者必须停止写入。[用例](../../apps/renderer/src/stores/__tests__/paste-same-dir.test.ts)

13 项条件跳过包括 macOS 回收站 7 项、真实 Windows 剪贴板 2 项、跨卷移动 1 项、真实 RAR 解压 1 项和 NanaZip 2 项。Windows 使用测试目录和独立用户配置。剪贴板、回收站枚举和故障使用隔离替身，未清空真实回收站，未对个人文件执行删除。Linux 同名拦截测试在 Windows 上执行，未验证原生 Linux 环境下的实际恢复命令。

本页链接的 `out` 和 `release` 文件位于当前工作区，清理构建目录会移除相应的本地证据与测试版。
