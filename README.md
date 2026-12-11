<div align="center">

<img src="public/icons/raytab-sun-128.png" alt="RayTab" width="72" height="72" />

# RayTab

**简洁、本地优先的浏览器新标签页扩展**

<p>
  <a href="https://chromewebstore.google.com/detail/raytab-%E6%96%B0%E6%A0%87%E7%AD%BE%E9%A1%B5/ohddbfganmdbdpliobijhggejccmbjce">
    <img src="https://img.shields.io/badge/Chrome-应用商店-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Chrome 应用商店" />
  </a>
  <a href="https://microsoftedge.microsoft.com/addons/detail/raytab-%E6%96%B0%E6%A0%87%E7%AD%BE%E9%A1%B5/dlgmihoidkjaehodnlcpaekcccjkebko">
    <img src="https://img.shields.io/badge/Edge-加载项商店-0078D7?style=flat-square&logo=microsoftedge&logoColor=white" alt="Microsoft Edge 加载项" />
  </a>
  <a href="https://github.com/bbbzi711/RayTab/releases">
    <img src="https://img.shields.io/github/v/release/bbbzi711/RayTab?style=flat-square&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/bbbzi711/RayTab/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/bbbzi711/RayTab/ci.yml?style=flat-square&label=CI" alt="CI Status" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/bbbzi711/RayTab?style=flat-square&label=License" alt="MIT License" />
  </a>
</p>

[简介](#简介) · [界面预览](#界面预览) · [主要功能](#主要功能) · [安装](#安装) · [隐私与数据](#隐私与数据) · [开发与贡献](#开发与贡献)

</div>

---

## 简介

RayTab 是一款开源浏览器新标签页扩展，支持 Chrome、Microsoft Edge 与 Firefox。

它以**本地优先、低打扰、数据可控**为设计原则：开箱即用，无需注册账号即可整理常用网站；搜索、时钟、壁纸与同步能力均按需启用，数据默认留在浏览器本地。

## 界面预览

![RayTab 主界面](docs/images/preview-home.png)

<details>
<summary>文件夹展开</summary>

![文件夹展开](docs/images/preview-folder.png)

</details>

<details>
<summary>外观与设置</summary>

![外观与设置](docs/images/preview-settings.png)

</details>

## 主要功能

- **网站与分组整理**：通过分组、文件夹与拖拽整理常用网站，支持快捷收藏当前浏览的网页。
- **图标与界面自定义**：内置常见网站矢量图标并支持从官网获取，也可自定义文字图标、底色或上传裁切；主题、壁纸、时钟、搜索与布局均可按需调整。
- **灵活的搜索体验**：兼容浏览器默认搜索，也支持切换或添加自定义搜索引擎。
- **导入、备份与同步**：支持浏览器书签导入与完整备份恢复，并可按需接入自己的云端同步服务（如 WebDAV）。

## 安装

### 应用商店（推荐）

- **Chrome**：[Chrome 应用商店 — RayTab 新标签页](https://chromewebstore.google.com/detail/raytab-%E6%96%B0%E6%A0%87%E7%AD%BE%E9%A1%B5/ohddbfganmdbdpliobijhggejccmbjce)
- **Microsoft Edge**：[Microsoft Edge 加载项 — RayTab 新标签页](https://microsoftedge.microsoft.com/addons/detail/raytab-%E6%96%B0%E6%A0%87%E7%AD%BE%E9%A1%B5/dlgmihoidkjaehodnlcpaekcccjkebko)

### 手动安装 / 尝鲜版

可前往 [GitHub Releases](https://github.com/bbbzi711/RayTab/releases) 下载对应浏览器的压缩包，或本地构建后加载：

- **Chrome / Edge**：打开扩展管理页（`chrome://extensions` / `edge://extensions`）→ 开启「开发者模式」→ 选择「加载已解压的扩展程序」。
- **Firefox**：打开 `about:debugging#/runtime/this-firefox` → 选择「临时载入附加组件」并指向构建目录中的 `manifest.json`（未签名包为临时加载，重启浏览器后需重新载入）。

## 隐私与数据

RayTab 坚持本地优先，默认将数据保存在当前浏览器中，不包含广告或追踪统计，仅在你主动使用相关功能时发起必要的网络请求。

具体的权限用途、网络请求范围与合规说明请以 [PRIVACY.md](PRIVACY.md) 为准。

## 开发与贡献

环境与依赖版本见 [package.json](package.json)，架构说明与开发约定见 [AGENTS.md](AGENTS.md)。

```sh
git clone https://github.com/bbbzi711/RayTab.git
cd RayTab
pnpm install --frozen-lockfile
pnpm run dev        # 启动开发模式（更多脚本见 package.json）
pnpm run build      # 构建生产包
```

- 遇到问题或有改进建议，欢迎提交 [Issues](https://github.com/bbbzi711/RayTab/issues) 或 Pull Requests。
- 本项目基于 [MIT License](LICENSE) 开源。
