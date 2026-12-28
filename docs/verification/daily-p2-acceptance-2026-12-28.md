# Tabula 日常文件管理 P2 验收

2026 年 12 月 28 日 · Windows x64 · Electron 33.4.11 · Tabula 0.1.0

本轮从本地提交 `9e92404` 开始，覆盖[调研文档第三组 12–17](./daily-file-manager-gaps-2026-12-28.md)。测试先用独立目录与配置跑功能，再让本机 Electron 直接加载 Windows 包的 app.asar 和随包资源复验，最后执行完整回归。6 组隐藏窗口测试的 [15 个检查点](../../out/verification/daily-p2/acceptance.json) 全部通过。文末列出采用替身的系统接口。

## 12　标签检索和智能文件夹

从侧栏「整理 → 智能文件夹」选择文件标签或最近修改条件，固定后可直接从侧栏打开。

- 将两个目录的文件打上「待审核」标签，固定标签后在同一页找到了两个文件。
- 固定「近 7 天的 PNG」，同时匹配 .png 和 .PNG，排除过期图片。新增一张后切走再打开，结果从 2 项变为 3 项，状态栏显示 3 项、已选 1 项。
- 移除两个虚拟集合后重新读取配置，集合列表为空，4 份测试文件与原标签均保留。日期按每次打开的时间向前滚动，额外测试验证了跨期失效与重叠目录去重。

[集合管理](../../out/verification/daily-p2/p2-collections.png) · [刷新后的结果](../../out/verification/daily-p2/p2-smart.png) · [界面断言](../../out/verification/daily-p2/offscreen-collections.json)

## 13　命名工作区

从侧栏「工作区」保存当前布局，使用「切换」恢复到当前窗口，或选择「新窗口打开」。

- 分别保存「开发」单栏和「美术验收」双栏。切回「开发」后恢复原选中项，另一个布局独立保留。
- 移走「美术验收」里一个标签所指目录，再另开窗口加载。两个窗格均出现，只有缺失目录对应的标签报错，另一栏正常显示。切换到同栏有效标签后恢复，原「开发」窗口仍保留选中项。
- 工作区保存布局、标签、历史和选择。P1 临时搜索结果的内容仍属于原窗口会话，长期使用的动态条件可固定到智能文件夹。

[工作区管理](../../out/verification/daily-p2/p2-workspaces.png) · [失效目录隔离](../../out/verification/daily-p2/p2-missing.png) · [窗口断言](../../out/verification/daily-p2/offscreen-spaces.json)

## 14　左右目录比较与单向增量复制

在「目录比较」中选择两侧目录、方向及要排除的目录名。默认排除 .git、node_modules 和 Temp。先点「比较并预演」，核对新增、覆盖和跳过项，再执行。

- 预演列出了仅左侧、仅右侧、左侧较新、同时间但内容不同，另有 1 项内容一致、1 个临时目录被排除。预演没有写入文件。
- 预演后改动目标文件，执行被拒绝。重新预演再执行，共写入 3 项，逐一比对内容，目标独有文件保留了外部改动。没有复制 Temp。
- 额外验证右到左、嵌套新增、目标更新、文件与目录冲突、父子目录拒绝、重复执行无新增项。比对采用文件内容摘要，读取量会随目录增大。单向复制不删除目标独有文件。

[复制预演](../../out/verification/daily-p2/p2-compare.png) · [目录和内容断言](../../out/verification/daily-p2/offscreen-compare.json)

## 15　7z 内浏览及选取解压

选中 .7z 文件按空格，在预览面板进入目录、勾选文件或子目录，再选择目标位置。密码仅用于当前解码请求。

- 使用本地创建的真实加密 7z 样本，未提供密码时提示需要密码，错误密码返回错误。正确密码可列出中文目录。只提取「中文 目录/红色.txt」，核实中文内容相符，同目录另一文件及根目录文件均未写入。
- 预放同名文件后再次解压，报告冲突并保留原内容。解码过程中取消，报告已取消，测试目标中没有写入该文件。另测整个目录选择、无效成员、多个成员中的同名冲突。
- 7z 引擎随程序分发，使用独立工作线程中的内存文件系统。单个压缩包和单次所选解压数据分别限制在 256 MiB。遇到链接或不安全路径拒绝处理。同名文件不自动覆盖。若取消时已进入文件写入阶段，界面报告已写入项数。

[勾选中文文件](../../out/verification/daily-p2/p2-seven.png) · [解压断言](../../out/verification/daily-p2/offscreen-seven.json) · [引擎与资源校验](../../out/verification/daily-p2/package-check.json)

## 16　重复文件清理

在「查找重复文件」中扫描后可选优先保留目录，调整勾选项，预览保留与移走清单，再确认移入回收站。

- 选取优先目录，预览明确保留 KEEP.txt，拟移走 remove.txt，预计 9 B。每组至少留一份，硬链接默认保留。清空回收站后才可能释放空间。
- 扫描后把保留文件改成同长度的不同内容，执行被拒，测试回收目录为空。重扫后只移动目标副本，保留优先目录中的文件。后端另测全部勾选、重复请求、待移走文件变化和存留文件变化。
- 正式代码使用系统回收站。测试中将该调用替换为向隔离目录移动文件，实际检查了移动后的两处文件，未改动用户回收站。

[清理预览](../../out/verification/daily-p2/p2-duplicates.png) · [复查和移动断言](../../out/verification/daily-p2/offscreen-dup.json)

## 17　云盘和网络位置

从「云盘与网络」查看同步目录或输入共享路径。同步目录只在打开面板时查询，来源包括 OneDrive 环境变量、Dropbox 配置与 Windows 同步提供程序注册信息。

- 使用隔离的 OneDrive 路径并注入占位属性，在详情视图中区分本地与仅在线，再切换网格并来回滚动。120 个仅在线 PNG 触发 **0 次**缩略图请求。另测已下载、脱机和访问时召回标志，以及多个来源的目录去重。
- 在双栏中将一个目录读取延迟 2.8 秒，点击「取消加载」，另一栏保持可用。重新连接后列出 connected.txt，等待旧请求返回后仍保持新结果。
- 此项验证了应用的目录发现、属性解释、缩略图请求和取消逻辑。没有实连第三方云账号或断开真实 SMB 服务，未测量云客户端网络流量。已经进入系统调用的目录读取可能等待操作系统返回，取消后其结果不会写回窗格。

[仅在线标记](../../out/verification/daily-p2/p2-cloud.png) · [单栏取消](../../out/verification/daily-p2/p2-offline.png) · [连接断言](../../out/verification/daily-p2/offscreen-cloud.json)

## 构建、交付与回归

- [Windows x64 安装包](../../release/daily-p2-setup/Tabula-0.1.0-Setup.exe)和[免安装版 Tabula.exe](../../release/daily-p2/win-unpacked/Tabula.exe)均已生成。免安装版须保留同目录资源。安装包未签名，未安装或发布。
- [生产构建](../../out/verification/daily-p2/build.log)、[打包](../../out/verification/daily-p2/package.log)、[NSIS 编译](../../out/verification/daily-p2/setup.log)均退出 0。包内 26 个 JS、MJS、HTML、CSS 文件与构建产物一致，7z 引擎、工作线程和许可文件共 5 个逐字节校验通过，安装包 SHA-512 与生成清单一致。
- 自动化覆盖[文件服务](../../apps/main/src/main/services/__tests__/daily-p2.test.ts)、[窗格与选择](../../apps/renderer/src/stores/__tests__/daily-p2.test.ts)及[压缩包菜单](../../apps/renderer/src/components/context-menu/__tests__/archive-menu.test.ts)。[首次回归](../../out/verification/daily-p2/regression-first.log)唯一失败是旧测试明确禁止在 7z 菜单中显示内置解压。保留外部应用选择器断言，另测内置解压的文件和目标目录参数。
- [类型检查](../../out/verification/daily-p2/typecheck.log)退出 0。[定向复测](../../out/verification/daily-p2/focused.log)覆盖 13 个文件，108 项全部通过。
- [最终完整回归](../../out/verification/daily-p2/regression.log)执行 `pnpm run test --reporter=verbose`，退出 0，用时 36.70 秒。99 个测试文件中 97 个通过、2 个条件跳过。**共 725 项，712 通过、0 失败、13 条件跳过**。定向测试与回归有重叠，数量不累加。
- 条件跳过包括 macOS 回收站 7 项、真实 Windows 剪贴板 2 项、NanaZip 2 项、真实 RAR 样本 1 项、跨卷移动 1 项。未改变这些测试的启用条件。
