# 跨端核对、架构边界与安装包校验

## 跨端源码映射

- **网页源目录**：同级 `json-web/` 顶层共享领域目录 `components/`、`composables/`、`styles/`、`themes/`、`utils/`、`workers/`（Web 站点专属层物理隔离在 `json-web/site/`）。
- **扩展源目录**：本仓库 `src/{components,composables,styles,themes,utils,workers}/`（扩展专属层物理隔离在 `src/extension/`）。如果未检出网页工程，说明缺少跨端对照，继续执行可独立完成的扩展检查。
- **共享领域目录**：`src/utils/{convert,diff,dom,i18n,jsonEngine,masking,monaco,repair,sort,storage,structure}/`、`src/components/{dialogs,floating,workbench}/`、`src/composables/`、`src/styles/`、`src/themes/`、`src/workers/`，以及构建与静态门禁脚本 `scripts/vite/`、`scripts/checks/`（由 `scripts/checks/check-cross-repo-sync.mjs` 三层 SHA-256 门禁守护）。同步时按语义对比合并，不直接整文件覆盖扩展。

## 扩展独立入口与适配差异

以下模块属于扩展外壳或保留扩展适配差异，同步网页修改时不得被 Nuxt / 网站逻辑覆盖：

- **扩展独有入口与组件**：`src/App.vue`、`src/extension/*`（含 `JsonResponseCaptureSwitch.vue`、`SmallScreenNotice.vue`、捕获存储与权限桥接等）、`src/utils/jsonToolMessage.ts`。
- **工作台与弹窗保留差异**：`src/components/JsonToolWorkbench.vue`、`src/components/loadJsonToolWorkbench.ts`、`useWorkbenchActions.ts`、`useWorkbenchMaskingAndExport.ts`、`useWorkbenchLayoutAndTabs.ts`、`SettingsDialog.vue`、`DataMaskingDialog.vue`、`DataMaskingCustomPanel.vue`、`useToolSettings.ts`、`useDiffMode.ts`、`useJsonArchives.ts`、`editorTypography.ts`、`src/utils/i18n/workbench.ts`。
  - 修复 Diff 新标签页**必须基于当前 `index.html` 地址**打开，退出时使用 History API 更新参数，严禁硬编码网站的 `/tool/json` 或博客路由。
  - 语言切换原地更新；首次引导传入 `:extension="true"`（4 步流程）。
  - `.capture-notice`（在 `glass/base.css` 与 `retro/base.css`）与 `.review-invitation`（置于 `@layer dialogs` / `@layer workbench` / `@layer themes-variant`）保留扩展专属样式层规则。

## 严禁迁入扩展的网页内容

- URL 获取、cURL、客户端证书请求；分享、我的分享、在线反馈、扩展推广入口。
- 网站全屏／退出全屏切换、设置及全局悬浮滚动条 / SSR / SEO / hydration 适配。
- Nuxt 路由、Nitro 配置、Vite `rolldownOptions`（扩展固定使用 Vite 7 `rollupOptions` 与本地 CSP）、指纹采集、WASM 分享鉴权与服务端 API。

## CSS `@layer`、权限与本地构建边界

- `scripts/vite/css-cascade-layers.mjs` 在构建阶段将 Element Plus / Monaco / highlight.js 样式封装进 `@layer vendor` 并与 `<head>` 首行声明对齐；不在主题或基础样式中靠堆叠 `!important` 覆盖级联。
- `scripts/checks/check-local-only.mjs` 强制校验离线边界：Manifest 安装时仅限 `storage`、`scripting`、`activeTab`；HTTP/HTTPS 仅限 `optional_host_permissions`；禁止静态 `content_scripts`；CSP `connect-src` 与 `worker-src` 仅限 `'self'`。
- 所有脚本、Worker 与字体资源随扩展打包，设置/存档/修复 Diff 使用扩展本地存储域。

## 测试、升版与安装包校验

- **全量与定向测试**：`npm test` 通过 `scripts/tools/register-typescript-tests.mjs` 运行；定向运行示例：
  `node --import ./scripts/tools/register-typescript-tests.mjs --test --test-concurrency=2 tests/engine/jsonFormatting.test.mjs`
- **专项回归**：`npm run score:go` 查看 Go 结构体推断评分（依赖本机 Go）；`npm run test:settings-scrollbar` 验证设置弹窗滚动条宽度（依赖 `tests/browser` 依赖与本机 Chrome）。
- **构建检查**：`npm run build` 自动包含严格类型检查（含 `vite.config.ts` 与 Monaco 构建脚本）及 `scripts/checks/check-local-only.mjs`。
- **升版同步规范**：仅在版本发布任务授权下，同步递增 `package.json`、`public/manifest.json` 版本号并执行 `npm install --package-lock-only` 同步锁文件。
- **防覆盖打包与核验**：`npm run package` 先重建 `dist/` 再生成 `release/` 下对应版本 `.zip`、`.build-info.json` 与 `.zip.sha256`，同版本产物已存在时拒绝覆盖（不篡改构建信息迎合旧 ZIP）。上传或交付前必须运行 `npm run verify-package` 校验源码摘要与 ZIP SHA-256。
- **手工加载提示**：在 `chrome://extensions` 加载 `dist/` 或解压后的发布目录（包含 `manifest.json` 的那一层），确认零加载错误、入口与 Worker 正常；`store/` 文案与素材仅在发布任务时更新。
