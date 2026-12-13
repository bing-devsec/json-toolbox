import { restoreDisplayEscapeText } from '../jsonEngine/formatter';
import { formatJsonText, parseJsonInput, stringifyJsonValue } from '../jsonEngine/service';
import { JsonInputParseError, type JsonFormatterOptions } from '../jsonEngine/types';

import type { RepairEdit } from './contextualRepair/types';
import { prepareRepairInput } from './repairEscapeProtector';
import { hasLeadingLogTimestamp, selectRepairRoots } from './repairRoots';
import { normalizeRepairValues } from './repairValueTokens';

export { normalizeRepairValues } from './repairValueTokens';
export type FormatStage = 'parsing' | 'repairing' | 'formatting' | 'saving';
export interface RepairFormatResult {
    formatted: string;
    repaired?: string;
    repairEngine?: 'contextual' | 'legacy';
    /** 仅当编辑偏移量直接对应原始输入时才可用。 */
    repairEdits?: RepairEdit[];
}

/** 解码粘贴的 HTML 引号分隔符，同时保持已有引号的业务文本原样不变。 */
function normalizeHtmlQuoteDelimiters(input: string): string {
    if (!/&(?:quot|#34|#x22);/i.test(input)) return input;
    const parts: string[] = [];
    let index = 0, start = 0;
    while (index < input.length) {
        const char = input[index];
        if (char === '#' || input.startsWith('//', index)) {
            while (index < input.length && !/[\r\n\u2028\u2029]/.test(input[index])) index++;
            continue;
        }
        if (input.startsWith('/*', index)) {
            const close = input.indexOf('*/', index + 2);
            index = close < 0 ? input.length : close + 2;
            continue;
        }
        if (char === '"' || char === "'" || char === '“' || char === '‘') {
            const quote = char === '“' ? '”' : char === '‘' ? '’' : char;
            index++;
            while (index < input.length) {
                if (input[index] === '\\') { index += 2; continue; }
                if (input[index++] === quote) break;
            }
            continue;
        }
        const entity = input[index] === '&' ? /^&(?:quot|#34|#x22);/i.exec(input.slice(index, index + 8))?.[0] : undefined;
        if (entity) {
            parts.push(input.slice(start, index), '"');
            index += entity.length;
            start = index;
        } else index++;
    }
    if (!parts.length) return input;
    parts.push(input.slice(start));
    return parts.join('');
}

/** 确定性拒绝：兼容回退绝不能凭空捏造缺失的数据。 */
export class JsonRepairSafetyError extends Error {
    constructor(message: string) {
        super('JSON repair needs review: ' + message);
        this.name = 'JsonRepairSafetyError';
    }
}

export async function formatWithOptionalRepair(input: string, options: JsonFormatterOptions, repairEnabled: boolean, onStage: (stage: FormatStage) => void = () => {}): Promise<RepairFormatResult> {
    onStage('parsing');
    try {
        const formatted = formatJsonText(input, options);
        input = '';
        onStage('formatting');
        return { formatted };
    } catch (error) {
        // 保留现有的 JSON/JSON5 成功路径，且绝不重试资源或格式化失败。
        if (!repairEnabled || !(error instanceof JsonInputParseError)) throw error;
        let parsed;
        onStage('repairing');
        const { repairJsonWithContext } = await import('./contextualRepair/parser');
        const { repairEscapedRoot } = await import('./contextualRepair/escapedRoot');
        const root = repairEscapedRoot(input);
        if (root.text !== undefined) {
            // 传输解码会改变源码偏移量；为 Diff 保留完整的
            // 已修复文本，但不暴露解码后的编辑偏移量。
            onStage('parsing');
            const formatted = formatJsonText(root.text, options);
            onStage('formatting');
            return {
                repaired: root.text,
                formatted,
                repairEngine: 'contextual',
            };
        }
        if (root.recognized) throw new JsonRepairSafetyError(root.reason ?? 'Escaped root boundary cannot be determined reliably');
        let source = normalizeHtmlQuoteDelimiters(input);
        let candidate = repairJsonWithContext(source);
        if ((candidate.status === 'unsupported' || (candidate.status === 'unsafe' && hasLeadingLogTimestamp(source))) && candidate.text === undefined) {
            // 仅在完成完整容器检查后才对主要内容与对等记录进行分类。
            // 根节点提取后，源码编辑绝不再作为原始偏移量对外声明。
            const roots = selectRepairRoots(source, (text, start) => {
                const framed = repairJsonWithContext(text.slice(start), {}, { stopAfterRoot: true });
                if (framed.status === 'unsafe' || framed.status === 'limit') {
                    throw new JsonRepairSafetyError(framed.reason ?? 'The JSON root has an uncertain boundary');
                }
                if (framed.status === 'unsupported' && !framed.legacyCompatible) {
                    throw new JsonRepairSafetyError('An extension has an uncertain container boundary');
                }
                return framed.rootEnd === undefined ? undefined : { end: start + framed.rootEnd, profileText: framed.text };
            });
            if (roots !== source) {
                source = roots;
                candidate = repairJsonWithContext(source);
            }
        }
        if (candidate.status === 'unsafe' || candidate.status === 'limit') {
            throw new JsonRepairSafetyError(candidate.reason ?? 'The input cannot be repaired reliably');
        }
        if (candidate.text !== undefined) {
            // 二次启发式修复可能会因为合法字符串内恰好包含 JSON 片段
            // 而破坏本已合法的外层文档。
            // 在不构建 AST 的情况下做校验；绝不使用 visitor 的值来重新生成文本，
            // 从而完整保留精确数字、重复键和字符串内容。
            const { visit } = await import('jsonc-parser/lib/esm/main.js');
            let strict = true;
            visit(candidate.text, { onError: () => { strict = false; } }, {
                disallowComments: true, allowTrailingComma: false, allowEmptyContent: false,
            });
            if (strict) {
                onStage('parsing');
                const formatted = formatJsonText(candidate.text, options);
                onStage('formatting');
                return {
                    repaired: candidate.text,
                    formatted,
                    repairEngine: 'contextual',
                    repairEdits: source === input ? candidate.edits : undefined,
                };
            }
            // 上下文恢复优先解决结构问题。复用现有的词法兼容转换逻辑来处理
            // JSON5 注释、引号和字面量转义；绝不将数值数据重新序列化为字符串。
            const { jsonrepair } = await import('jsonrepair');
            const protectedInput = prepareRepairInput(normalizeRepairValues(candidate.text), Boolean(options.encodingMode));
            let repairedRaw: string;
            let repaired: string;
            try {
                repairedRaw = jsonrepair(protectedInput.text);
                repaired = restoreDisplayEscapeText(repairedRaw, protectedInput.escapeMap);
            } catch (conversionError) {
                const message = conversionError instanceof Error ? conversionError.message : String(conversionError);
                // 转换后文本的偏移量不对应原始编辑器源码。
                throw new Error('JSON repair failed: ' + message.replace(/ at position \d+/, ''));
            }
            // 在对外暴露任何结果或部分编辑前，先校验完整输出。
            onStage('parsing');
            let formatted: string;
            if (options.encodingMode && protectedInput.escapeMap.size > 0) {
                parsed = parseJsonInput(repairedRaw, options);
                for (const [placeholder, escape] of protectedInput.escapeMap) {
                    parsed.escapeMap.set(placeholder, escape);
                }
                onStage('formatting');
                formatted = stringifyJsonValue(parsed.data, parsed.escapeMap, options);
            } else {
                formatted = formatJsonText(repaired, options);
                onStage('formatting');
            }
            return {
                repaired,
                formatted,
                repairEngine: 'contextual',
                repairEdits: source === input && repaired === candidate.text ? candidate.edits : undefined,
            };
        }
        // 不要仅通过添加引号就把普通文本强行变成合法的 JSON 字符串。
        // 上方的根节点提取仍会接收包含 JSON 容器的粘贴日志或 JSONP。
        if (source === input && !/^[\s;]*(?:[\[{｛［]|\/)/.test(input)) {
            throw new JsonRepairSafetyError('No recognizable JSON container was found');
        }
        // 仅在完成完整结构扫描后才允许进入兼容路径。部分未受支持的解析结果
        // 绝不能放任旧引擎凭空捏造未出现过的字段值。
        const completeRootRegex = /^\s*\/(?:\\.|[^/\\\r\n])+\/[a-z]*\s*$/i.test(input);
        if (!candidate.legacyCompatible && !completeRootRegex) {
            // 先前的内嵌字符串识别器会校验整个外层文档，且绝不填充缺失值。
            // 保留该受限的窄兼容路径，而非放开无限制的旧版修复。
            if (source.length <= 32768) {
                const { findEmbeddedJsonStringRepair } = await import('./repairEmbeddedJsonStrings');
                const embedded = findEmbeddedJsonStringRepair(source);
                if (embedded !== undefined) {
                    onStage('parsing');
                    const formatted = formatJsonText(embedded, options);
                    onStage('formatting');
                    return { repaired: embedded, formatted, repairEngine: 'legacy' };
                }
            }
            throw new JsonRepairSafetyError('An unsupported extension has an uncertain structural boundary');
        }
        // 扩展语法（JSONP、Mongo 包装器等）保留其既有行为。
        // 在判定为不安全或超出预算后，刻意禁用此回退路径。
        const legacy = await import('./legacyJsonRepair');
        const result = await legacy.formatWithOptionalRepair(input, options, true, onStage);
        return { ...result, repairEngine: 'legacy' };
    }
}
