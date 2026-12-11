# RayTab 隐私说明

更新日期：2026-12-11

RayTab 是一款本地优先的新标签页扩展（适用于 Chrome、Microsoft Edge 与 Firefox）。**没有账号系统、广告或遥测统计，也不读取浏览历史。**

## 本地数据

- 你的网站、分组、文件夹、设置、图标与本地壁纸默认只保存在当前浏览器的本地存储（IndexedDB）中。
- 你可以随时在页面中编辑、删除或导出备份；卸载扩展或清除浏览器扩展数据会移除本地内容。

## 权限用途

- **当前标签页信息**：仅在你点击扩展工具栏弹窗收藏网页时读取当前页的标题与网址。
- **书签权限（可选）**：仅在你主动点击「读取浏览器书签」导入时申请并读取。
- **搜索引擎**：Chromium 版默认通过浏览器 Search API 调用你的默认搜索引擎；切换到内置或自定义引擎后，仅在提交搜索时将关键词发送到对应搜索地址，不记录搜索历史。

## 网络请求

RayTab 仅在以下明确场景发起网络请求：

- 获取网站图标时，命中本地精选库的域名无需联网。未收录的域名，或在编辑器中对精选图标点击「重新获取」时，扩展会请求目标网站及其声明的图标资源。请求不带 Cookie 或 Referer，也不经过第三方图标代理。保存后从本地读取。
- **在线壁纸（可选）**：默认使用本地渐变背景，不发起网络请求。主动切换时，「精选摄影」请求 Unsplash（`images.unsplash.com`），「每日图片」请求 `bing.biturl.top`，自定义在线壁纸请求你填写的图片地址。
- **WebDAV 同步（可选）**：仅在你主动填写服务器地址与账号后，通过 HTTPS 将分组、网站、设置及图标同步到你指定的 WebDAV 服务器（默认手动同步，可按需开启每日自动同步）。凭据仅保存在本机，不会写入备份或日志；断开同步会清除本机凭据，不会删除云端文件。

## Chrome Web Store Limited Use

RayTab 对从 Google API 获得的信息的使用遵守 [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-privacy/)（包括 Limited Use 要求），仅用于本说明披露的新标签页管理、书签导入、备份与用户自配的同步功能，不出售或用于广告等无关用途。

## English Summary

RayTab (Chrome, Edge, Firefox) is local-first: no accounts, ads, analytics, telemetry, or browsing history access. Sites, folders, settings, and icons are stored locally in your browser.

- **Permissions**: Active tab URL/title is read only when you click the toolbar popup to save a site; bookmarks permission is requested only when you explicitly import browser bookmarks.
- **Network**: Default background is a local gradient with zero network requests. Curated icons resolve locally. The editor can also retrieve the original icon on request. Network requests happen only for direct website icon discovery (no cookies/referrer, no third-party favicon proxy), optional online wallpapers (Unsplash, `bing.biturl.top`, or your custom URL), and optional user-configured HTTPS WebDAV sync. WebDAV credentials stay local and are never included in backups or logs.
- **Limited Use**: RayTab's use of information received from Google APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements.

如有隐私相关问题，请通过 [GitHub Issues](https://github.com/bbbzi711/RayTab/issues) 联系。
