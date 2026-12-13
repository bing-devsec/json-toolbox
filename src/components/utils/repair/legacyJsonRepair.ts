import { restoreDisplayEscapeText } from '../jsonEngine/formatter';
import { formatJsonText, parseJsonInput, stringifyJsonValue } from '../jsonEngine/service';
import { JsonInputParseError, type JsonFormatterOptions } from '../jsonEngine/types';

import { findEmbeddedJsonStringRepair } from './repairEmbeddedJsonStrings';
import { prepareRepairInput } from './repairEscapeProtector';
import { selectRepairRoots } from './repairRoots';
import { findStringBoundaryRepair, insertMissingObjectCommas } from './repairStringBoundaries';
// 保留兼容管线，但共享精度安全的词法规范化器。
import { normalizeRepairValues } from './repairValueTokens';

export type FormatStage = 'parsing' | 'repairing' | 'formatting' | 'saving';
export interface RepairFormatResult { formatted: string; repaired?: string }

export { normalizeRepairValues } from './repairValueTokens';

export async function formatWithOptionalRepair(input: string, options: JsonFormatterOptions, repairEnabled: boolean, onStage: (stage: FormatStage) => void = () => {}): Promise<RepairFormatResult> {
    onStage('parsing');
    try {
        const formatted = formatJsonText(input, options);
        onStage('formatting');
        return { formatted };
    } catch (error) {
        // 格式化器、栈或内存错误不是语法错误，绝不能触发另一次昂贵的解析。
        if (!repairEnabled || !(error instanceof JsonInputParseError)) throw error;
        let parsed;
        onStage('repairing');
        const boundaryCandidate = findStringBoundaryRepair(input);
        if (boundaryCandidate !== undefined) {
            // 第二个语法错误不能丢弃原本清晰的字符串边界。
            // 仅补全确定的对象分隔符，然后一次性校验组合后的编辑结果。
            const boundaryRepair = insertMissingObjectCommas(boundaryCandidate);
            let boundaryParsed;
            try {
                // 在根节点选择之前先做校验：周围文本不能掩盖真正的闭合引号。
                boundaryParsed = parseJsonInput(boundaryRepair, options);
            } catch (candidateError) {
                if (!(candidateError instanceof JsonInputParseError)) throw candidateError;
            }
            if (boundaryParsed) {
                onStage('formatting');
                return { repaired: boundaryRepair, formatted: stringifyJsonValue(boundaryParsed.data, boundaryParsed.escapeMap, options) };
            }
        }
        const embeddedRepair = findEmbeddedJsonStringRepair(input);
        if (embeddedRepair !== undefined) {
            const embeddedParsed = parseJsonInput(embeddedRepair, options);
            onStage('formatting');
            return { repaired: embeddedRepair, formatted: stringifyJsonValue(embeddedParsed.data, embeddedParsed.escapeMap, options) };
        }
        const { jsonrepair } = await import('jsonrepair');
        const protectedInput = prepareRepairInput(normalizeRepairValues(selectRepairRoots(input)), Boolean(options.encodingMode));
        let repairedRaw: string;
        try { repairedRaw = jsonrepair(protectedInput.text); }
        catch (error) {
            // 受保护文本中的偏移量不对应原始编辑器位置，不要将其暴露为原始位置。
            const message = error instanceof Error ? error.message : String(error);
            throw new Error('JSON repair failed: ' + message.replace(/ at position \d+/, ''));
        }
        const repaired = restoreDisplayEscapeText(repairedRaw, protectedInput.escapeMap);
        onStage('parsing');
        if (options.encodingMode && protectedInput.escapeMap.size > 0) {
            parsed = parseJsonInput(repairedRaw, options);
            for (const [placeholder, escape] of protectedInput.escapeMap) {
                parsed.escapeMap.set(placeholder, escape);
            }
        } else {
            parsed = parseJsonInput(repaired, options);
        }
        onStage('formatting');
        return { repaired, formatted: stringifyJsonValue(parsed.data, parsed.escapeMap, options) };
    }
}
