import { JsonPlusFormatter } from './formatter';
import { tryStreamFormatCompatJson } from './streamFormatCompatJson';
import type { JsonFormatResult, JsonFormatterOptions, JsonParseResult } from './types';

export { formatJsonParseErrorMessage } from './parseErrorMessages';
export { JsonInputParseError } from './types';

const createFormatter = (options: JsonFormatterOptions): JsonPlusFormatter =>
    new JsonPlusFormatter(options.encodingMode ?? false, options.indentSize, options.arrayNewLine, options.preserveNumberLiterals);

export const parseJsonInput = (input: string, options: JsonFormatterOptions): JsonParseResult => createFormatter(options).parseJson5(input);

export const stringifyJsonValue = (data: unknown, escapeMap: Map<string, string>, options: JsonFormatterOptions, compressed: boolean = false): string => {
    const formatter = createFormatter(options);
    return compressed ? formatter.compress(data, escapeMap) : formatter.format(data, escapeMap);
};

export const formatJsonText = (input: string, options: JsonFormatterOptions): string => {
    const streamed = tryStreamFormatCompatJson(input, options, false);
    if (streamed !== null) return streamed;
    const formatter = createFormatter(options);
    const parsed = formatter.parseJson5(input);
    return formatter.format(parsed.data, parsed.escapeMap);
};

export const compressJsonText = (input: string, options: JsonFormatterOptions): string => {
    const streamed = tryStreamFormatCompatJson(input, options, true);
    if (streamed !== null) return streamed;
    const formatter = createFormatter(options);
    const parsed = formatter.parseJson5(input);
    return formatter.compress(parsed.data, parsed.escapeMap);
};

export const formatJsonInput = (input: string, options: JsonFormatterOptions): JsonFormatResult => {
    const formatter = createFormatter(options);
    const parsed = formatter.parseJson5(input);
    return {
        ...parsed,
        formatted: formatter.format(parsed.data, parsed.escapeMap),
    };
};

export const compressJsonInput = (input: string, options: JsonFormatterOptions): JsonFormatResult => {
    const formatter = createFormatter(options);
    const parsed = formatter.parseJson5(input);
    return {
        ...parsed,
        formatted: formatter.compress(parsed.data, parsed.escapeMap),
    };
};
