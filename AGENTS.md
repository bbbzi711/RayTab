# RayTab

RayTab 是以网站图标管理为核心的 WXT + React + TypeScript 新标签页扩展。

调整功能或交互前，先看[产品方向](docs/product.md)。涉及既有取舍时查阅[重要决策](docs/decisions.md)。

- 界面复用 `src/components/ui/` 和全局主题变量。基础控件样式在共享组件中维护。
- 持久化修改先提交 Repository 事务，成功后再更新 Zustand。
- 同步凭据仅保存在本机，不进入备份、日志或普通缓存。权限和网络请求遵循[隐私说明](PRIVACY.md)。
- E2E 加载已构建的 Chrome 扩展，运行前先执行 `pnpm run build`。
- 不在 `main` 上直接开发。获准提交时使用中文 Conventional Commits。
- 优先通过 PR 合入 `main`，等待 `Validate RayTab` 通过后再合并。
- 获准发布后，在 `main` 打与 `package.json` 版本一致的 `vX.Y.Z` 标签。
