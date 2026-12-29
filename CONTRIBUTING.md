# 参与 Tabula 开发 · Contributing to Tabula

[简体中文](#简体中文) · [English](#english) · [GitHub Issues](https://github.com/sundywangyang/tabula/issues)

## 简体中文

### 反馈问题和建议

先[搜索已有讨论](https://github.com/sundywangyang/tabula/issues)，再选择[问题反馈或功能建议](https://github.com/sundywangyang/tabula/issues/new/choose)。请写明 Tabula 版本或提交号、操作系统、运行方式、复现步骤、期望结果和实际表现。涉及文件操作时注明是本地盘、移动设备、同步目录还是网络共享。

请使用临时目录与样本文件复现。对外分享截图和日志前，移除账号、真实文件路径、令牌及私人内容。请勿在公开 Issue 中上传敏感数据。

### 本地开发

按 [README](README.md#安装与启动) 安装依赖并启动项目。界面代码在 `apps/renderer`，跨进程接口在 `apps/bridge`，文件和系统操作在 `apps/main`。修改接口时同步检查 preload、主进程处理和界面调用。

提交前在仓库根目录运行以下检查，[Windows CI](.github/workflows/ci.yml) 也会执行这些步骤。

```sh
pnpm typecheck
pnpm test
node scripts/test-reorder-tabs.mjs
pnpm build
```

- 修复问题时，在受影响模块附近补充回归测试。涉及文件写入时，请验证目标重名、取消和源文件被外部修改的情况。
- 测试删除、回收站或剪贴板操作时使用独立样本，避免改动日常文件和系统状态。跳过的实机测试请在 PR 中注明。
- 从 `master` 创建分支，每个 PR 聚焦一项改动。说明用户可见变化、验证结果和未覆盖场景。界面改动建议附实际运行截图。
- 更新对应的中英文说明。构建产物、调试脚本、个人配置和本地验收报告保留在本机。文档引用的产品截图放在 `docs/screenshots/`。

## English

### Feedback

[Search existing issues](https://github.com/sundywangyang/tabula/issues) before [reporting a bug or suggesting a feature](https://github.com/sundywangyang/tabula/issues/new/choose). Include the app version or commit, OS, build type, reproduction steps, expected outcome and actual result. For file operations, describe the storage involved, such as a local drive, sync folder or network share.

Reproduce problems with disposable files. Redact personal paths, accounts, tokens and private content before sharing screenshots or logs. Issues are public.

### Local development

Follow the [setup instructions](README.en.md#install-and-run). The UI lives in `apps/renderer`, IPC contracts in `apps/bridge`, and file and OS services in `apps/main`. When changing an API, check the preload bridge, main process handler and UI caller together.

Run the same four checks as [Windows CI](.github/workflows/ci.yml) from the repository root.

```sh
pnpm typecheck
pnpm test
node scripts/test-reorder-tabs.mjs
pnpm build
```

- Add regression tests near the affected code. For file writes, cover name conflicts, cancellation and external changes to the source.
- Isolate destructive and clipboard tests from personal files and system state. List any skipped platform checks in your pull request.
- Branch from `master` and keep the pull request focused. Describe the change, checks performed and remaining gaps. Include a running app screenshot for visible changes.
- Keep both READMEs current. Keep builds, debug scripts, local settings and verification reports out of Git. Store product screenshots referenced by the documentation under `docs/screenshots/`.

## Windows releases

1. Set the root `package.json` version to `X.Y.Z` or `X.Y.Z-preview.N`. Add release notes in `docs/releases/v<version>.md`. Merge the tested commit into `master`.
2. Run [Windows Release](.github/workflows/windows-release.yml) manually on `master` for a rehearsal. A disposable Windows runner installs a lower build and tests the in-app update against a local feed.
3. Push a matching `v<version>` tag to publish. The workflow checks the version and ancestry, tests, packages Windows x64, and verifies the installer, blockmap, checksums and channel manifest in a GitHub draft before publication. Previews get `preview.yml` and stay out of Latest. Stable builds get `latest.yml`.
4. Check the final live-upgrade step. It uses the published GitHub feed and verifies the downloaded installer, application restart and installed payload. If this step fails, the release is already public. Investigate before publishing a new version.

## License

[MIT](LICENSE)
