# RayTab AGENTS.md

RayTab 是基于 WXT + React + TypeScript 的浏览器新标签页扩展（Chrome/Edge MV3，Firefox MV2）。

## 常用命令

```sh
pnpm run typecheck
pnpm run format:check
pnpm test
pnpm run build          # test:e2e 依赖此构建产物
pnpm run build:firefox
pnpm run test:e2e       # 单文件：pnpm run test:e2e e2e/navigation/drag.spec.ts
```

## 核心目录

- 扩展入口与构建：`wxt.config.ts`、`src/entrypoints/`
- 界面组件与主题：`src/components/ui/`、`src/styles/globals.css`、`src/styles/home.css`
- 业务模块：`src/features/`（`navigation`、`appearance`、`settings`、`search`、`backup`、`import`、`onboarding`）
- 存储、同步与隐私：`src/storage/repository.ts`、`src/sync/core/engine.ts`、`src/security/`
- 隔离浏览器 E2E：`e2e/browser.ts`、`playwright.config.ts`

## 注意事项

- **状态与数据**：持久化修改先走 `Repository` 事务再更新 Zustand；外部/导入数据经 Zod 校验；保留旧版本数据与备份的兼容读取。
- **隐私与同步**：凭证和私密明文禁止写入日志、普通缓存或未授权服务；保留 Web Locks 本机互斥与远端 ETag/SHA 校验。
- **文案**：产品文案放在 `src/locales/`，`zh-CN` 与 `en` 的键必须保持一致（由 `tests/settings/i18n.test.ts` 校验）。
- **验证与边界**：改动后按影响面跑类型、格式、测试与构建，禁止通过跳过用例或削弱断言掩盖失败；未经明确要求不修改依赖、不提交或推送代码（获准提交时使用中文 Conventional Commits）。
