# Tabula 项目路线图

[README](../README.md) 提供操作入口和构建命令，[产品与技术设计](design.md) 说明数据流和实现边界。下表把可重复运行的测试放在对应功能旁，便于修改时找到回归用例。系统交互和安装还需在目标环境中单独验收。

## 已实现功能与回归入口

| 功能 | 当前范围 | 代表性测试 |
| --- | --- | --- |
| 目录与导航 | 首页、快速访问、目录树、历史路径、地址补全、键入定位和目录变化监听 | [地址栏](../apps/renderer/src/stores/__tests__/path-bar-completion.test.ts) · [目录监听](../apps/main/src/main/fs/__tests__/directory-watch.test.ts) |
| 视图与选择 | 详情、列表、分栏、画廊、网格，按目录记忆偏好，支持排序、分组、筛选、框选和反选 | [视图](../apps/renderer/src/stores/__tests__/native-views.test.ts) · [选择](../apps/renderer/src/stores/__tests__/roadmap-selection.test.ts) |
| 窗口与工作区 | 标签拖放、多窗格、逐窗口恢复、命名工作区和跨栏操作 | [窗口会话](../apps/renderer/src/stores/__tests__/window-session.test.ts) · [标签拖放](../apps/renderer/src/features/panes/__tests__/tab-drag.test.tsx) |
| 快捷键 | 自定义命令、Windows 和 Finder 预设、冲突预览及恢复默认 | [预设切换](../apps/main/src/main/store/__tests__/keymap-fallback.test.ts) |
| 文件操作 | 新建、移动、同名目录合并、批量改名、用所选项目新建文件夹、撤销与重做 | [文件操作](../apps/main/src/main/fs/__tests__/operations.integration.test.ts) · [撤销栈](../apps/main/src/main/undo/__tests__/undo-manager.test.ts) |
| 传输队列 | 进度、暂停、排序、重试、中断后核对并继续 | [任务恢复](../apps/main/src/main/fs/__tests__/transfer-jobs.test.ts) |
| 删除与回收站 | 删除确认、逐项结果、Windows 列表筛选、还原到原位置或指定目录 | [删除确认](../apps/renderer/src/stores/__tests__/delete-confirmation.test.ts) · [还原](../apps/main/src/main/providers/trash/__tests__/windows-restore.test.ts) |
| 搜索 | 当前目录筛选、多目录文件名搜索、按需索引、保存条件、全文扫描和结果定位 | [搜索标签](../apps/renderer/src/features/search/__tests__/saved-search.test.tsx) · [内容扫描](../apps/main/src/main/services/__tests__/scanner.test.ts) |
| 整理 | 文件标签、智能文件夹、逐项比较与单向复制、重复文件清理、云盘同步目录发现 | [整理服务](../apps/main/src/main/services/__tests__/daily-p2.test.ts) · [标签迁移](../apps/main/src/main/store/__tests__/metadata.integration.test.ts) |
| 预览与属性 | 空格快速预览、缩略图、详情、文件夹大小、权限和校验和 | [预览](../apps/renderer/src/stores/__tests__/preview-panel.test.ts) · [目录大小](../apps/main/src/main/fs/__tests__/dir-size.test.ts) |
| 归档 | ZIP / TAR / TGZ 创建和解压，7z 密码与成员选择，Windows RAR 浏览和选择解压 | [归档适配测试](../apps/main/src/main/providers/archive/__tests__) · [7z 测试](../apps/main/src/main/services/__tests__/daily-p2.test.ts) |
| 系统工具 | 文件剪贴板、外部拖放、打开方式、链接、图标、网络映射和可移动设备弹出 | [剪贴板](../apps/renderer/src/stores/__tests__/native-file-clipboard.test.ts) · [系统工具](../apps/main/src/main/services/__tests__/native-tools.test.ts) |
| 扩展 | 独立宿主、启动激活、面板、命令和经授权的标签与分屏操作 | [宿主生命周期](../apps/main/src/main/ext-host/__tests__/extension-host.test.ts) · [布局操作](../apps/renderer/src/stores/__tests__/layout-actions.test.ts) |

## 后续工作与验收条件

### 1. 扩展激活与贡献点

- 已接入 `onFileSystem:file`。维护目录打开与变更、`onCommand`、启停、权限、卸载与更新回退的回归用例。
- 已接入命令、快捷键、配置、主题、视图与预览器。用[本地示例](extensions.md)回归注册、调用、注销及主题还原。
- 区分布局操作的授权与 Node.js 进程本身的文件访问权限。验证未声明权限、拒绝访问、禁用后使用旧令牌均会失败。整体替换布局的请求应继续明确返回不支持。

### 2. Windows 系统互通

| 场景 | 实机验收条件 |
| --- | --- |
| 剪贴板与外部拖放 | 在资源管理器、Tabula 和接收应用之间核对文件名、文件数及实际内容，覆盖复制、剪切、中文路径、同名冲突及取消 |
| 回收站 | 用独立样本检查原位置与指定目录还原、重名处理、权限不足和读取失败。失败状态应有明确提示 |
| 网络盘与云盘 | 在真实 SMB / NFS 服务器验证错误凭据、盘符冲突、断开及重连。使用同步客户端核对仅在线文件在浏览时的下载行为 |
| 系统入口与设备 | 确认资源管理器菜单、文件夹图标刷新和默认应用设置可用。检查可移动设备忙碌、成功弹出和重新插入后的界面状态 |

### 3. Windows 安装与升级

- 核对安装包中的辅助程序、7z 资源和扩展宿主。若随包提供内置扩展，检查安装位置与生产发现目录一致。
- 分别从干净配置和已有配置启动，验证安装、升级、卸载、右键菜单清理以及设置、标签、收藏和布局的保留。

### 4. 会话与数据一致性

- 继续覆盖旧版单窗口布局迁移、多窗口不同关闭顺序、命名工作区中路径失效，以及搜索结果重新查询。
- 继续验证外部改名在不同文件系统上的文件编号稳定性，覆盖同名替换、目录后代、修改图标与撤销重做。
- 在磁盘写满、设备断开和应用异常退出后检查恢复提示。目标已变化或源文件缺失时，禁止直接覆盖。

### 5. 性能、跨平台和发布

- 对比同一批大小目录的启动、静置、地址跳转、连续选择和重新聚焦。记录响应耗时、进程树 CPU 时间和峰值内存，补充长时间运行与任务取消场景。
- 分别在 macOS、Linux 构建和安装，验证窗口恢复、快捷键、回收站、终端及拖放。macOS 另需确认 Finder 替身和文件 URL 剪贴板。
- 在已安装的测试版本上验证签名、更新检查、下载失败处理、升级和配置保留。

## 范围限制

全文搜索按需提取文字，不提供常驻全文索引和 OCR。云盘入口依赖本机同步客户端。扩展商店提供随包工具及手动刷新的官方目录。系统级文件版本、ZIP64、加密 RAR、第三方自助上架及文档站暂未纳入上述交付范围。
