# Windows 回收站大列表修复验收

2026 年 12 月 28 日 · Windows x64 · Electron 33.4.11 · Tabula 0.1.0

[修复版安装包](../../release/trash-fix-setup/Tabula-0.1.0-Setup.exe) · [免安装版](../../release/trash-fix/win-unpacked/Tabula.exe)

## 复现与修复

Windows Shell 枚举到 5,835 项。按旧版字段计算，压缩 JSON 约 1.49 MiB。旧版用 `execFile` 收集完整输出，[实测](../../out/verification/trash-fix/before.json)收到 1,048,576 字节后报 `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`。另外，Shell 第 1 列是原目录，按本机显示格式解析第 2 列的删除时间也会失败。

新版[读取逻辑](../../apps/main/src/main/providers/trash/windows-list.ts)用管道逐批接收 UTF-8 JSON，每批最多 128 项。进程正常退出且收到结束标记后才交付列表。读取中断、连续 30 秒没有新批次或解析失败时提示重试。名称、原目录和日期改读 Windows Shell 属性。[列表](../../apps/renderer/src/features/trash/TrashPane.tsx)只挂载可视行和相邻行，排序仍覆盖全部条目。

## 验收记录

| 场景 | 实测结果 |
| --- | --- |
| [本机只读脚本](../../out/verification/trash-fix/after.json) | 46 批，共 5,835 项，收到 1,815,756 字节，用时 3.105 秒 |
| [打包版打开与刷新](../../out/verification/trash-fix/real.json) | 从点击到可见行出现分别为 5.312 秒、3.450 秒。两次均为 5,835 个不同条目，都有名称、原路径和有效日期，数量与 [Shell 统计](../../out/verification/trash-fix/shell-count.json)一致 |
| 打包版按名称排序并滚到底部 | 最后一行完整可见，首尾各挂载 34 行 |
| [模拟 20,037 项](../../out/verification/trash-fix/fixture.json) | 读取失败后重试、排序、到底、返回顶部保留选择、刷新和空列表均通过。[首屏](../../out/verification/trash-fix/preview-top.png) · [末屏](../../out/verification/trash-fix/preview-bottom.png) |
| [PowerShell 分批边界](../../out/verification/trash-fix/boundaries.json) | 使用合成数据替换 Shell 输入，保留实际序列化代码，0、1、127、128、129、8,193 项均通过 |
| [自动化测试](../../apps/main/src/main/providers/trash/__tests__/windows-list.test.ts) | 覆盖超过 1 MiB 的真实管道、Unicode、末批单项、输出中断、错误退出、超时和重试 |
| [完整回归](../../out/verification/trash-fix/regression.log) | 719 项通过，0 项失败。13 项按平台、外部程序、跨卷和剪贴板条件跳过 |
| [构建校验](../../out/verification/trash-fix/package-check.json) | 类型检查、构建通过。包内 26 个程序文件与构建结果一致，5 个归档组件与源文件一致，安装包 SHA-512 与构建清单一致 |

实机验证在隔离配置的隐藏 Electron 窗口内加载修复版的 `app.asar` 与随包资源。实际回收站的列表请求直接走应用主进程，仅记录统计值。测试屏蔽删除、还原和清空操作，截图仅用于合成列表。安装包未签名，未在本机安装。
