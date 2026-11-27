# RayTab

**简洁流畅的新标签页，专注整理你的常用网站。**

RayTab 是一款开源浏览器新标签页扩展。用图标、分组和文件夹整理网站，打开新标签页就能快速访问；搜索、时钟和壁纸让日常使用更方便。数据默认保存在浏览器中，无需注册账号或自建服务器。

[功能](#功能) · [安装](#安装) · [隐私](#隐私) · [开发](#开发) · [反馈与贡献](#反馈与贡献)

## 功能

- **网站整理**：拖拽排序、跨分组移动、收纳到文件夹；右键编辑、移动或删除，也可进入批量管理。
- **图标管理**：自动获取网站提供的图标，支持文字图标、上传图片、裁切与底色选择；已保存图片从本地加载。
- **快速收藏**：通过扩展弹窗添加当前网站，选择分组或文件夹，回到新标签页即可访问。
- **简洁桌面**：搜索、时钟、日期和壁纸按需设置，支持明暗主题、中英文界面与简洁模式。
- **私密空间**：与普通空间分开管理网站；启用密码保护后，私密数据在本机加密保存。
- **数据掌握在自己手中**：导入浏览器书签或书签 HTML，导出包含设置和图片的备份；可在「设置 → 同步备份」连接 WebDAV。

连接后默认每 24 小时自动同步，也可点「立即同步」。同步加密分组需先解锁，勾选「包含加密分组」并输入同步密码。同一字段发生冲突时采用云端值，本机版本可在「可恢复的本机改动」找回。

旧 GitHub 或 Gitee 备份可从原仓库下载，在「同步备份 → 恢复 → 本地文件」导入。

## 安装

目前提供 Chrome／Edge（Manifest V3）与 Firefox（Manifest V2）构建。安装包可通过下方开发命令在本地生成，发布流程见[发布版本](#发布版本)。

### Chrome

1. 解压 `raytab-版本号-chrome.zip`，或使用本地构建目录 `.output/chrome-mv3/`。
2. 打开 `chrome://extensions`，启用「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。
4. 打开新标签页，完成首次设置。

### Edge

使用与 Chrome 相同的 Chromium ZIP，解压后打开 `edge://extensions`，开启开发人员模式并选择“加载解压缩的扩展”。商店提交材料另行准备，生成 ZIP 不代表已通过商店审核。

### Firefox

1. 解压 `raytab-版本号-firefox.zip`，或使用本地构建目录 `.output/firefox-mv2/`。
2. 打开 `about:debugging#/runtime/this-firefox`。
3. 点击「临时载入附加组件」，选择目录中的 `manifest.json`。

Firefox 构建声明最低版本为 140。当前 ZIP 未签名，用于开发和临时加载，重启浏览器后需要重新载入；长期安装需经过 Mozilla 签名。实际浏览器验收范围见[验收记录](docs/modernization-validation.md)。

## 隐私

RayTab 不提供账号、广告或遥测，不读取浏览历史。网站、设置和图片默认保存在本机，只有主动配置同步后，才会将所选空间的数据发送到你指定的位置。

自动图标只请求所填网站及其声明的图标、Manifest、CDN 等资源，不使用第三方品牌目录或 favicon 代理；私密空间只在主动获取时请求。

Chrome 和 Edge 共用的 Chromium 版首次选中「默认」，通过浏览器的 Search API 使用浏览器设置的搜索引擎。Firefox 版首次选中必应。你可以切换到 RayTab 内置或自定义的引擎，选择会在重载和重启后保留。

默认与精选壁纸来自 Unsplash，每日壁纸通过 bing.biturl.top 请求；用户在线壁纸请求填写的地址，本地壁纸不发起图片请求。完整的数据与网络请求说明见[隐私说明](PRIVACY.md)。

同步仅接受 HTTPS，认证请求不自动跟随重定向。WebDAV 用户名和密码保存在当前浏览器本地，未额外加密，以支持重启后继续自动同步；凭据不进入备份和同步文件。普通空间备份可读，不能把 HTTPS 传输理解为所有本地及云端内容都已加密。断开同步会删除本地连接配置，不删除云端文件。

卸载扩展或清除浏览器数据可能删除本地内容，建议定期导出备份。

## 开发

项目使用 Node.js 24 和 pnpm，包管理器版本以 `package.json` 的 `packageManager` 为准。

```sh
pnpm install --frozen-lockfile
pnpm run dev              # Chrome 开发模式
pnpm run dev:firefox      # Firefox 开发模式
```

### 常用命令

| 命令                       | 用途                   |
| -------------------------- | ---------------------- |
| `pnpm run typecheck`       | TypeScript 检查        |
| `pnpm test`                | 单元与业务逻辑测试     |
| `pnpm run format:check`    | 格式检查               |
| `pnpm run format`          | 格式化                 |
| `pnpm run build`           | Chrome 生产构建        |
| `pnpm run build:firefox`   | Firefox 生产构建       |
| `pnpm run package`         | Chrome ZIP 打包        |
| `pnpm run package:firefox` | Firefox ZIP 与源码打包 |

构建结果位于 `.output/`；Chrome 构建和两平台打包完成后，会复制产物到 `dist/`。

### 扩展交互测试

首次运行需要安装 Playwright Chromium，并先构建扩展：

```sh
pnpm exec playwright install chromium
pnpm run build
pnpm run test:e2e
```

测试在隔离浏览器配置中运行，使用确定性图标和本地 HTTPS 模拟同步服务；仅信任 `e2e/sync/certs` 中专用测试证书的公钥，不放宽生产扩展的 TLS 校验。测试不读写日常浏览器配置或用户云端数据。失败截图与追踪位于 `artifacts/playwright/`。

验证本机正式 Chrome 或 Edge 时，可设置 `RAYTAB_E2E_BROWSER_EXECUTABLE` 为浏览器可执行文件的绝对路径，再运行同一套 `test:e2e`。工具通过浏览器级 CDP 在临时配置中加载生产扩展；调试开关与测试证书信任仅作用于该测试进程。启动预检失败即停止整轮测试。macOS 的 Codex Seatbelt 沙箱会被启动保护拦截，需在允许启动浏览器的本机环境运行。

### 技术栈

WXT + React + TypeScript，Tailwind CSS 与 Radix UI/shadcn 构建界面，Lucide 提供界面图标。
Zustand 管理共享状态，React Hook Form + Zod 处理保存型表单，i18next 支持国际化，Sonner 提供通知。
数据使用 IndexedDB + idb 保存，Web Crypto 保护私密数据，Web Locks 处理本机同步互斥；拖拽与图标裁切分别使用 dnd-kit 和 React Easy Crop。

开发约定见 [AGENTS.md](AGENTS.md)，产品方向见[产品定位](docs/product-direction.md)。

## 发布版本

[检查工作流](.github/workflows/ci.yml)在分支推送和 Pull Request 时运行格式、逻辑、Chromium 扩展交互测试与两平台打包检查。
[发布工作流](.github/workflows/release.yml)由 `vX.Y.Z` 正式版本标签触发：校验标签与 `package.json` 版本一致，完成检查和打包，再创建 GitHub Release，生成更新说明并上传 Chrome / Firefox ZIP。

维护者按以下顺序发布：

1. 确定版本号，提交并推送包含版本更新的代码到 `main`。
2. 等待该提交 SHA 对应的 `main` 检查全部通过；检查失败先修复，保持计划版本号，不提前打正式标签。
3. 在通过检查的提交上创建与 `package.json` 一致的 `vX.Y.Z` 标签并推送，等待发布工作流完成，再核对 Release 和安装包。

临时网络或执行故障直接重跑失败任务，不因此增加版本号；重跑仍使用原提交，代码修复需先提交并重新检查。已正式发行的版本原则上保持固定，产品更新使用新版本号。
此流程不自动向浏览器商店上架，Firefox 包也不会自动获得签名。

## 反馈与贡献

欢迎通过 [Issues](https://github.com/bbbzi711/RayTab/issues)反馈问题或提出改进，也欢迎修复、翻译和文档贡献。
报告问题时，请附浏览器版本、复现步骤和截图；请勿公开个人备份、同步凭据或私密内容。

## 许可与致谢

项目代码使用 [MIT 许可](LICENSE)。网站图标来自网站提供的图片或用户上传；搜索引擎标记等使用 Simple Icons，构建包内附第三方声明；相关素材保留各自许可，品牌名称与商标权归各自所有者。
