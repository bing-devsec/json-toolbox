# JSON 浏览器扩展开发入口

本仓库是独立本地 JSON 扩展。按当前 `package.json`、`public/manifest.json` 和源码确认版本与能力，保留已有工作区改动。

扩展开发、网页能力同步及安装包验证使用 [blog-extension](.agents/skills/blog-extension/SKILL.md)。

涉及扩展主题开发、主题样式修复或跨主题验收时，同时对照 [临时主题核查](.agents/skills/blog-extension-theme-check/SKILL.md)；局部修改只检查相关项，不扩大为全工程审计。

涉及 JSON 容错修复、嵌套转义恢复、多根主次筛选或修复预算时，按需对照 [json-repair-constraints](.agents/skills/json-repair-constraints/SKILL.md)。

- 共享 JSON 语义不等于共享 Nuxt 应用外壳；对照同级 `json-web` 的对应模块，按任务范围同步。
- 保留 `scripts/checks/check-local-only.mjs` 的本地处理与 CSP 约束，不能顺带引入博客 API、远程权限或 content scripts。
- `npm test` 使用项目注册器；`npm run build` 包含类型检查、本地约束校验及构建元信息。
- 只有需要安装包时再运行 `npm run package`、`npm run verify-package`，以当前源码生成的新包为证据。
- UI、Worker 与性能变更需要对应真实扩展页面检查；普通文案不要求百万行测试。
- 开发任务不会自动授权版本发布、商店提交、Git 提交或推送。

## 生产代码注释规范

- **统一使用中文**：`src/`、`public/`、`assets/` 与 `vite.config.ts` 的全部注释统一使用中文撰写（技术术语、符号名与 URL 可保留英文，指令注释如 `@ts-expect-error`、版权/生成头 `/*! ... */` 与纯类型 JSDoc 标签豁免）。
- **注释语法**：JS/TS（含 `<script>`）中说明逻辑用单行 `// ...`（双斜杠后留空格），导出接口或模块文档可用 `/** ... */` JSDoc，禁止使用非 JSDoc 块注释 `/* ... */`；HTML（`<template>`）统一单行 `<!-- ... -->`（两端留空格）；CSS（`.css` 与 `<style>`）统一 `/* ... */`（两端留空格）。
- **禁止冗余与脏注释**：不要保留 `====`、`----` 等长装饰分隔线、注释掉的残留代码、未跟踪的 `TODO/FIXME` 或仅复述标签名的无意义 HTML 注释；注释优先解释“为什么”与边界约束。
- **自动校验**：提交前运行 `npm run check:comments` 确认生产代码注释全部合规。
