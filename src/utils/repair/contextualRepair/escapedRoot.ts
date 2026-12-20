import { ChunkedStringBuilder } from '../../jsonEngine/stringBuilder';

import { createRepairLimits } from './limits';
import { repairJsonWithContext } from './parser';
import type { ContextRepairResult, RepairLimits } from './types';

type EscapedRootResult = ContextRepairResult & { recognized: boolean };

const escapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/**
 * 读取包含结构引号分隔符缺失转义的单层传输格式文本。
 * 内层字符串既有的转义对外层解码器保持不透明；原始引号
 * 不能替代内层转义序列中的业务引号。
 * 容器解析器随后必须无需编辑地接受整个解码后的根节点；
 * 不要将该识别逻辑与针对字符串或缺失值的猜测混用。
 */
export function repairMixedEscapedRoot(input: string, overrides: Partial<RepairLimits> = {}): EscapedRootResult {
    const limits = createRepairLimits(input.length, overrides);
    const started = Date.now();
    let work = 0, nextClockCheck = 0;
    // 经传输层转义的首个 token 不可能是普通 JSON 字符串；
    // 原始的首个 token 在完整解码根节点通过校验前仅作为探测标志。
    const recognized = /^[\s[{]*\\"/.test(input);
    const refuse = (status: 'unsupported' | 'unsafe' | 'limit', reason: string): EscapedRootResult =>
        ({ status, recognized, edits: [], reason, work });
    if (Object.values(limits).some(limit => !Number.isFinite(limit) || limit < 0)) {
        return refuse('limit', 'Invalid JSON repair limits');
    }
    const source = input.trim();
    if (!((source.startsWith('{') && source.endsWith('}')) || (source.startsWith('[') && source.endsWith(']')))
        || !source.includes('\\"')) return refuse('unsupported', 'No escaped object or array root was found');
    const output = new ChunkedStringBuilder();
    let index = 0, inString = false, innerEscape = false, missingEscapes = 0, encodedDelimiters = 0;
    while (index < source.length) {
        const start = index;
        let char = source[index++];
        const rawQuote = char === '"';
        if (char === '\\') {
            const escaped = source[index++];
            if (Object.hasOwn(escapes, escaped)) char = escapes[escaped];
            else if (escaped === 'u' && /^[\da-fA-F]{4}$/.test(source.slice(index, index + 4))) {
                char = String.fromCharCode(parseInt(source.slice(index, index + 4), 16));
                index += 4;
            } else return refuse('unsafe', 'An outer escape is incomplete or has more than one interpretation');
        }
        work += index - start;
        if (work > limits.maxWork) return refuse('limit', 'JSON repair work limit reached');
        if (work >= nextClockCheck) {
            nextClockCheck = work + 1024;
            if (Date.now() - started >= limits.maxDurationMs) return refuse('limit', 'JSON repair time limit reached');
        }
        if (rawQuote && innerEscape) {
            return refuse('unsafe', 'A business quote needs a separate escape-layer decision');
        }
        if (inString && innerEscape) innerEscape = false;
        else if (inString && char === '\\') innerEscape = true;
        else if (char === '"') {
            inString = !inString;
            if (rawQuote) {
                if (++missingEscapes > limits.maxEdits) return refuse('limit', 'JSON repair edit limit reached');
            } else if (source[start + 1] === '"') encodedDelimiters++;
        }
        output.append(char);
    }
    if (!missingEscapes || !encodedDelimiters || inString || innerEscape) {
        return refuse('unsupported', 'No complete mixed-escape root boundary was established');
    }
    const remainingTime = limits.maxDurationMs - (Date.now() - started);
    if (remainingTime <= 0) return refuse('limit', 'JSON repair time limit reached');
    const candidate = repairJsonWithContext(output.toString(), {
        ...limits,
        maxWork: limits.maxWork - work,
        maxDurationMs: remainingTime,
        maxEdits: limits.maxEdits - missingEscapes,
    });
    const totalWork = work + (candidate.work ?? 0);
    if (candidate.status === 'limit') return { ...candidate, recognized, work: totalWork };
    if (candidate.status !== 'unchanged') {
        return { status: 'unsafe', recognized, edits: [], reason: 'Decoded mixed escapes require additional structural guesses', work: totalWork };
    }
    // 移除传输层会改变所有源码偏移量。仅对外暴露完整
    // 通过校验的文本；不要将解码后的偏移量作为原始编辑器编辑项发布。
    return { status: 'repaired', recognized: true, text: candidate.text, edits: [], work: totalWork };
}


/**
 * 逐层剥离完整的 ROOT 传输层，直到整个根节点通过校验。停在
 * 首个有效的对象/数组处：其内部字符串保留各自的转义层。
 * 最多可使用一层混合引号层完成恢复，并采用与上述单层路径
 * 相同的有界上下文校验。
 */
export function repairEscapedRoot(input: string, overrides: Partial<RepairLimits> = {}, maxLayers = 4): EscapedRootResult {
    const limits = createRepairLimits(input.length, overrides);
    const started = Date.now();
    let source = input.trim(), work = 0, recognized = false;
    const refuse = (status: 'unsupported' | 'unsafe' | 'limit', reason: string): EscapedRootResult =>
        ({ status, recognized, edits: [], reason, work });
    if (!Number.isInteger(maxLayers) || maxLayers < 1 || maxLayers > 4
        || Object.values(limits).some(limit => !Number.isFinite(limit) || limit < 0)) {
        return refuse('limit', 'Invalid JSON root escape repair limits');
    }
    const isContainer = (text: string): boolean => (text.startsWith('{') && text.endsWith('}'))
        || (text.startsWith('[') && text.endsWith(']'));
    if (!isContainer(source) || !source.includes('\\"')) {
        return refuse('unsupported', 'No escaped object or array root was found');
    }
    const remaining = (): RepairLimits => ({ ...limits,
        maxWork: Math.max(0, limits.maxWork - work),
        maxDurationMs: Math.max(0, limits.maxDurationMs - (Date.now() - started)),
    });
    for (let layer = 0; layer < maxLayers; layer++) {
        // 原生解码仅返回 TEXT，因此数字拼写与精度
        // 绝不经过 Number 处理。失败的尝试同样计入同一预算。
        work += source.length;
        if (work > limits.maxWork) return refuse('limit', 'JSON repair work limit reached');
        if (Date.now() - started >= limits.maxDurationMs) return refuse('limit', 'JSON repair time limit reached');
        let decoded: string;
        try {
            decoded = JSON.parse('"' + source + '"') as string;
        } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
            let multilineDecoded: string | undefined;
            if (/[\r\n\t]/.test(source)) {
                try {
                    multilineDecoded = JSON.parse('"' + source.replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"') as string;
                } catch (multilineError) {
                    if (!(multilineError instanceof SyntaxError)) throw multilineError;
                }
            }
            if (multilineDecoded === undefined) {
                const mixed = repairMixedEscapedRoot(source, remaining());
                work += mixed.work ?? 0;
                recognized ||= mixed.recognized;
                return { ...mixed, recognized, work };
            }
            decoded = multilineDecoded;
        }
        recognized = true;
        if (!isContainer(decoded.trim())) return refuse('unsafe', 'Decoded root is not a complete object or array');
        const candidate = repairJsonWithContext(decoded, remaining());
        work += candidate.work ?? 0;
        if (candidate.status === 'limit') return refuse('limit', candidate.reason ?? 'JSON repair budget reached');
        if (candidate.status === 'unchanged') {
            return { status: 'repaired', text: decoded, recognized, edits: [], work };
        }
        if (!decoded.includes('\\"')) return refuse('unsafe', 'Decoded root requires additional structural guesses');
        source = decoded.trim();
    }
    return refuse('limit', 'JSON root escape layer limit reached');
}
