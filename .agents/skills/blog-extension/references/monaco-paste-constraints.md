# Monaco 粘贴与升级约束

来自 `monaco-editor@0.52.2` 与 Lighthouse 13.6.0 `paste-preventing-inputs` 审计的源码核查结论。

## 审计告警根因（已知误报例外）

- Lighthouse 向原生 `readOnly` 不为真的 `textarea` 派发空 `paste` 合成事件，仅凭事件是否调用 `preventDefault()` 判定 `preventsPaste`。
- Monaco 0.52.2 的 `TextAreaInput` 有意调用 `preventDefault()` 接管默认粘贴，再读取 `clipboardData` 交由 `TextAreaHandler` → `ViewController.paste` 写入编辑器模型；`JsonToolWorkbench` / 编辑器的 `onDidPaste` 仅同步缩进，并未拦截粘贴。
- 因此 `paste-preventing-inputs` 属于自动审计与代理模型编辑器不匹配的误报例外，不能当作功能缺陷修复。

## 修改红线（禁止的做法）

- **禁止删除、绕过或提前短路 Monaco 原生 `preventDefault()`**，也不要为 `isTrusted` 或 Lighthouse 环境写特判分支；这会撕裂浏览器默认粘贴与模型粘贴路径，破坏撤销分组、选区替换、整行/多光标粘贴或引入第三方事件回归。
- **禁止将可编辑输入区 `textarea` 标为 `readOnly` 或隐藏**以躲避审计。
- **禁止仅为了消除该告警升级 Monaco 并启用 `EditContext`**：0.52.2 无该选项，0.53+/0.55+/0.56+ 调整了输入通道、语言命名空间与 ESM 入口，会直接冲击 `scripts/vite/monaco-single-editor.mjs`、`scripts/vite/monaco-large-folding.mjs` 的源码指纹守卫与大文件折叠补丁，且相关版本曾有键盘粘贴回归记录。
- 只读预览区保持公开选项 `domReadOnly` 与 `readOnly` 一致即可；若调整只读属性策略，必须单独验证复制、选择、查找、键盘导航、辅助技术与只读/可编辑切换（`domReadOnly` 同时影响代理框 IME composition）。

## 未来故意迁移 Monaco 时的最低验证门槛

若后续因明确版本任务升级 Monaco 或重构输入通道，小样本粘贴不能替代验证，必须覆盖真实浏览器的：普通粘贴（含中文与 emoji）、选中替换、连续撤销/重做、整行复制粘贴、多光标粘贴与单次撤销、右键与键盘粘贴、中文 IME 组合输入、只读预览复制与查找、模式/语言切换，以及标明文件规模的大文本粘贴。
