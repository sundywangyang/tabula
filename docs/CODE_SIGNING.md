# Code signing policy · 代码签名政策

[English](#english) · [隐私政策 / Privacy policy](https://github.com/sundywangyang/tabula/blob/master/docs/PRIVACY.md) · [Windows 发布记录](https://github.com/sundywangyang/tabula/releases)

## 当前状态

当前 Windows 安装包未签名。Tabula 正在为申请 [SignPath Foundation](https://signpath.org/) 的开源项目签名服务做准备，尚未获批。现有版本没有基金会背书。请从项目的 GitHub Releases 下载，并比对同一版本的 SHA256SUMS.txt。校验值可以验证文件是否一致，无法证明发布者身份。

如获批并正式启用签名，签名版本将使用以下署名。此署名不适用于当前版本。

> Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## 责任与审批

| 职责 | 负责人 | 工作 |
| --- | --- | --- |
| 提交 | [sundywangyang](https://github.com/sundywangyang) | 维护源码、依赖锁、构建脚本和工作流 |
| 审查 | [sundywangyang](https://github.com/sundywangyang) | 合并前审查外部贡献，重点核对依赖、权限和构建来源 |
| 签名批准 | [sundywangyang](https://github.com/sundywangyang) | 启用签名后逐次核对源提交、测试、产物和签名范围，手动批准每个发布请求 |

参与者必须在 GitHub 和 SignPath 上使用多因素认证。上述角色描述了本项目的审批责任，未对个人账户状态作出认证。

仅允许签署由本项目公开源码和版本化脚本在 [GitHub Actions](https://github.com/sundywangyang/tabula/blob/master/.github/workflows/windows-release.yml) 中构建的自有发布产物。第三方组件不使用本项目的签名身份。每次发布须检查 Tabula 产品名和产品版本、依赖许可、安装与升级结果。签名启用后，应对最终签名文件生成校验值与更新清单。发现来源或内容异常时停止发布并配合调查。

## English

**Current status.** Windows installers are unsigned. Tabula is preparing to apply for the [SignPath Foundation](https://signpath.org/) open-source program. The foundation has not approved or signed these releases. Download from [GitHub Releases](https://github.com/sundywangyang/tabula/releases) and compare the installer with SHA256SUMS.txt for the same release. A matching hash verifies file consistency. It does not authenticate the publisher.

The attribution above is reserved for future releases signed after approval.

**Responsibilities.** [sundywangyang](https://github.com/sundywangyang) is the committer, reviewer and designated signing approver. The maintainer reviews external contributions before merging them and must manually approve each release signing request once signing is enabled. Review covers source, dependencies, build scripts, permissions, test results and provenance. All team members must use multi-factor authentication for both GitHub and SignPath. This policy does not attest to individual account settings.

Only Tabula's own artifacts built from the public repository by the versioned [GitHub Actions workflow](https://github.com/sundywangyang/tabula/blob/master/.github/workflows/windows-release.yml) are eligible. Third-party binaries remain outside the project's signing scope. Check product names and versions, licenses, installation and upgrades for each release. Once signing is enabled, generate hashes and update manifests from the final signed files. Stop a release if provenance or content is in doubt and investigate the discrepancy.

See the [privacy policy](https://github.com/sundywangyang/tabula/blob/master/docs/PRIVACY.md#english) for local data, network requests and update preferences.
