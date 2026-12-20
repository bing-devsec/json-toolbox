---
name: json-repair-constraints
description: 约束 JSON 容错修复、上下文解析器、嵌套转义字符串恢复、多根主次筛选与修复预算的修改边界；当修改 src/utils/repair/、修复 Worker 链路、修复语料或排查误修/拒绝策略时使用。
---

# JSON 上下文容错修复约束

仅在修改 JSON 容错修复相关代码、语料或排查误修/拒修问题时按需遵循本规范。

## 核心模块与对照资源

- 核心入口与实现：`src/utils/repair/jsonRepair.ts`、`legacyJsonRepair.ts`、`contextualRepair/{parser,strings,edits,escapedRoot,limits,types}.ts`、`repairRoots.ts`、`repairRootPriority.ts`、`repairSnapshots.ts`。
- 配套语料与对比脚本：`tests/fixtures/jsonContextRepairCases.json`、`scripts/benchmarks/compare-json-repair.mjs`。

## 核心底线：拒绝猜值

- 缺字段值、数组空项、残缺指数、歧义数字、真正截断且无边界证据的字符串，以及超出扫描预算的输入，**必须返回 `unsafe` 或 `limit`**。
- 严禁强行补 `null`、`0` 或伪造业务内容；不能以“盲目提高修复成功率”为目标放宽拒绝条件。
- 合法 JSON / JSON5 继续走既有格式化快路径，不进入修复预算；资源异常与格式化异常不得被当作语法错误重试。

## 容器状态机与原文编辑

- `parser.ts` 使用显式容器栈（`kind`、`closer`、`state`、`keyEnd`、`valueEnd`）跟踪对象（`key → colon → value → separator`）与数组（`value → separator`）；包装函数仅检查参数结构，不执行任何 JavaScript。
- 主路径只在原文游标上生成 UTF-16 偏移编辑 `{start, end, text, reason, risk}`，由 `edits.ts` 检查范围/重叠并通过分块字符串构造器一次应用，同位多插保持顺序，完整保留重复键、数字字面量与字符串空白。
- 全角结构标点与字符串外零宽字符仅在结构位规范化；HTML `&quot;` 实体仅在原本未被字符串或注释包住的位置规范化，正常字符串里的 `&quot;` 保持原文。

## 字符串与嵌套转义边界

- 优先保留正常闭合字符串，普通长字符串不受“必须短于前瞻长度”限制。
- 仅在换行后出现与容器栈一致的闭合序列或明确后续字段时，才考虑补全结束引号。
- 对以 `{` / `[` 开头的外层编码字符串，局部读取一层外层转义并用内部语法栈校验完整结构，只插入缺失的外层逃逸或明确分隔符；若最后一个内层字符串缺少闭合转义，须同时验证后续内层闭合符与真实外层结束引号。
- 真实外层兄弟字段（如 `"stats": ...`）是硬边界证据，不得为凑出合法 JSON 而将其吞入 `payload`；无法确定的候选必须丢弃全部编辑，不输出半成品。

## 多根主次筛选与兼容转换

- **适用范围**：仅在修复期存在多个独立根时触发（单个合法 JSON/JSON5、显式外层数组及字段内数据不经过筛选）。
- **角色归类**：按线性词法扫描与规范化 key 集合签名归类为 `对象记录`、`记录集合`、`原子包装`（单属性且值为非字符串原语）或 `附加值`（已移除 token 分数与 256 KiB 总字数门槛）。字符串一律按完整不透明值处理，重复 key 按最后值的形态计算，`Set`/`Map` 处理需避开 `__proto__`、`constructor` 等干扰。
- **拒绝优先**：任何片段遇到 `unsafe` / `limit` 先整体拒绝，不为筛选忽略坏数据；仅当根外明确裸日期时间/日志标记触发 `unsafe` 且未超 `limit` 时才进入日志提取。有记录证据时保留记录、集合、独立日志帧与直接 key 关联的原子包装，移除孤立附加值；无记录证据时按原顺序全部保留。
- **兼容链路**：进入兼容词法转换（`legacyCompatible`）前，**必须使用已应用上下文编辑的文本**，避免回退丢掉已补引号/标点；结构边界不确定的 `unsupported` 禁止进入不受限旧修复路径。超长十六进制通过 `BigInt` 转十进制、不经 `Number`；仅在编辑可直接重放于原文且转换未改写文本时暴露 `repairEdits`。

## 默认扫描预算

- 容器深度 `128`、原文编辑数 `256`、工作量 `input.length * 8 + 32768`、扫描时间 `2500 ms`、局部前瞻 `32768` UTF-16 单元（仅覆盖容器/字符串扫描，仍在可终止 Worker 链路中运行）。

## 验证方法

新增失败样本时先编写独立预期结构/字面量（不将旧引擎输出直接当真值），再运行：

```sh
node --import ./scripts/tools/register-typescript-tests.mjs --test --test-concurrency=2 tests/repair/*.test.mjs
node --import ./scripts/tools/register-typescript-tests.mjs scripts/benchmarks/compare-json-repair.mjs
```

涉及大文件修复吞吐时补充 `--large=250000` 对照检查。
