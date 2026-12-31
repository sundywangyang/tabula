# Tabula 隐私政策 · Privacy policy

本说明适用于随附本政策的版本。旧版的更新行为可能不同。

## 本地数据

文件浏览、搜索、比较、预览和解压在本机执行。Tabula 会在本机保留设置、工作区、历史、索引、缩略图和诊断日志。为识别外部改名，Tabula 会在本机保存带标签、图标或收藏项目及相关目录的路径、设备号、文件编号和创建时间。扩展设置和所选主题也保存在本机。日志可能包含文件路径。可在「设置 → 关于」打开日志目录。向他人提供日志前请先删去私人信息。解压密码仅用于本次读取或解压，不写入任务记录，也不作为命令行参数传递。

## 更新与选择

Windows 安装版默认在首个窗口显示约 5 秒后检查更新，之后每 6 小时检查一次。安装时可取消勾选「自动检查更新」，也可在「设置 → 关于」随时关闭。关闭后不再发起新的后台检查，已经开始的请求可能会完成。仍可选择「立即检查」。下载和重启安装需要用户操作。

检查更新时，Tabula 会向 GitHub 请求发布记录及对应通道的更新清单。下载时会访问 GitHub 及其文件分发服务。服务方会接收 IP 地址、请求时间、请求路径和客户端等网络信息。更新组件可能在本地保存随机标识 .updaterId，Tabula 会清空更新请求中的该标识值。更新请求不包含用户文件内容、浏览历史、解压密码或诊断日志。

GitHub 隐私声明 https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement

## 其他网络访问

内置工具和商店中随包提供的扩展可以离线使用。「设置 → 扩展 → 检查更新」会请求 GitHub 上的公开扩展目录，选择在线安装或更新时会下载相应代码。请求不包含本机安装清单、工作区路径或文件内容。Tabula 保存启用状态和拒绝访问布局的选择。「本次允许」在停用、更新或退出后失效。布局授权只限制扩展对 Tabula 标签和窗格接口的使用。

打开共享目录、访问云同步文件或使用外部应用时，系统可能与相应服务器或同步服务通信。用户安装的扩展可独立访问文件和网络，请仅启用可信扩展并查阅其隐私说明。提交 GitHub Issue 时，请避免公开私人路径、文件内容和账号信息。

## English

This policy covers builds distributed with it. Older releases may handle updates differently.

Tabula processes browsing, search, comparisons, previews and extraction locally. Settings, workspaces, history, indexes, thumbnails and diagnostic logs may persist on your computer. To recognize external renames, Tabula stores local paths, device and file numbers and creation times for tagged, customized or pinned items and related folders. Extension settings and the selected theme also stay on your computer. Logs may contain file paths. Open the log folder under Settings → About and redact private details before sharing logs. Archive passwords stay in memory for the operation and are excluded from job records and command-line arguments.

Windows builds check for updates about five seconds after the first window opens and every six hours by default. Clear “Check for updates automatically” during installation or turn it off in Settings → About. This stops new background checks. Pending requests may finish. You can still check manually. Downloads and restarts require your action.

Tabula requests release information and channel manifests from GitHub. Downloads may also use GitHub's distribution services. These services receive connection information such as your IP address, request time, path and client details. The updater may store a local random identifier in .updaterId. Tabula clears its value in update requests. These requests exclude your files, browsing history, archive passwords and logs.

GitHub privacy statement https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement

Bundled tools and store entries work offline. Checking for extension updates requests the public catalog from GitHub. Selecting an online install or update retrieves the corresponding code. These requests exclude the local inventory, workspace paths and file contents. Tabula stores enabled states and decisions to deny layout access. Temporary layout grants expire on disable, update or exit and govern only Tabula's tab and pane APIs.

Shared folders, cloud-synced files and external applications can contact their respective services. Extensions you install can access files and networks independently. Review their policies and only enable extensions you trust. Keep private paths, content and account details out of public GitHub issues.
