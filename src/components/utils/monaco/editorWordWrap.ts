import { JSON_UNSAFE_LONG_LINE_CHARS } from '../jsonComplexity';

type JsonToolWordWrapMode = 'off' | 'on';

export interface JsonToolWordWrapOptions {
    wordWrap: JsonToolWordWrapMode;
    wordWrapOverride1: JsonToolWordWrapMode;
    wordWrapOverride2: JsonToolWordWrapMode;
}

export const JSON_TOOL_LONG_LINE_RENDER_PREVIEW_CHARS = 10000;
export const JSON_TOOL_UNSAFE_LONG_LINE_THRESHOLD = JSON_UNSAFE_LONG_LINE_CHARS;

export const getJsonToolWordWrapOptions = (singleLineDisplay: boolean): JsonToolWordWrapOptions => {
    const mode: JsonToolWordWrapMode = singleLineDisplay ? 'off' : 'on';

    // 当 wordWrapOverride1/2 保持为 "inherit" 时，Monaco 会对长行占主导的 model 强制启用视口换行；
    // 需保持三项配置完全一致。
    return {
        wordWrap: mode,
        wordWrapOverride1: mode,
        wordWrapOverride2: mode,
    };
};

/**
 * 由工作台提供最终生效的设置。仅检测到长行时仍保留 Monaco 原生的单行预览与
 * “显示更多”提示；只有显式展开不安全长行时，才会在该行移除前强制设置 singleLineDisplay=false。
 */
export const getJsonToolLongLineViewOptions = (singleLineDisplay: boolean) => ({
    ...getJsonToolWordWrapOptions(singleLineDisplay),
    stopRenderingLineAfter: singleLineDisplay ? JSON_TOOL_LONG_LINE_RENDER_PREVIEW_CHARS : -1,
    wrappingStrategy: 'simple' as const,
});
