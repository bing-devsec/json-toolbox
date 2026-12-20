import { formatJsonText, parseJsonInput, stringifyJsonValue, type JsonFormatterOptions, type JsonParseResult } from '../utils/jsonEngine';

interface ReadonlyValueRef<T> {
    readonly value: T;
}

interface UseJsonEngineCtx {
    indentSize: ReadonlyValueRef<number>;
    arrayNewLine: ReadonlyValueRef<boolean>;
    preserveNumberLiterals: ReadonlyValueRef<boolean>;
    encodingMode: ReadonlyValueRef<boolean>;
}

interface JsonEngineRuntimeOptions {
    indentSize?: number;
    arrayNewLine?: boolean;
    preserveNumberLiterals?: boolean;
    encodingMode?: boolean;
}

/**
 * 绑定当前格式化配置，提供解析、格式化、压缩和序列化入口。
 * 调用时可传入单次覆盖项，不修改持久化设置。
 */
export const useJsonEngine = (ctx: UseJsonEngineCtx) => {
    /** 合并单次调用参数与响应式默认配置，避免各入口重复读取 ref。 */
    const resolveOptions = (options?: JsonEngineRuntimeOptions): JsonFormatterOptions => ({
        indentSize: options?.indentSize ?? ctx.indentSize.value,
        arrayNewLine: options?.arrayNewLine ?? ctx.arrayNewLine.value,
        preserveNumberLiterals: options?.preserveNumberLiterals ?? ctx.preserveNumberLiterals.value,
        encodingMode: options?.encodingMode ?? ctx.encodingMode.value,
    });

    const parse = (input: string, options?: JsonEngineRuntimeOptions): JsonParseResult => parseJsonInput(input, resolveOptions(options));

    const formatText = (input: string, options?: JsonEngineRuntimeOptions): string => formatJsonText(input, resolveOptions(options));

    const stringify = (data: unknown, escapeMap: Map<string, string> = new Map<string, string>(), options?: JsonEngineRuntimeOptions, compressed: boolean = false): string => stringifyJsonValue(data, escapeMap, resolveOptions(options), compressed);

    return {
        resolveOptions,
        parse,
        formatText,
        stringify,
    };
};
