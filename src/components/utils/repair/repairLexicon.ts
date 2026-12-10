export const OPEN_TO_CLOSE_QUOTE: Record<string, string> = {
    '"': '"',
    "'": "'",
    '“': '”',
    '‘': '’',
};

export const getClosingQuote = (char: string | undefined): string | undefined =>
    char === undefined ? undefined : OPEN_TO_CLOSE_QUOTE[char];

export const isQuoteChar = (char: string | undefined): boolean =>
    getClosingQuote(char) !== undefined;

export const FULLWIDTH_PUNCTUATION: Record<string, string> = {
    '｛': '{',
    '｝': '}',
    '［': '[',
    '］': ']',
    '：': ':',
    '，': ',',
};

export const canonicalPunctuation = (char: string): string =>
    FULLWIDTH_PUNCTUATION[char] ?? char;

export const IDENTIFIER_START = /[$_\p{ID_Start}]/u;
export const IDENTIFIER_CONTINUE = /[$_\u200c\u200d\p{ID_Continue}]/u;
export const EXTENDED_KEY_PUNCTUATION = /^[-+.@]$/;

export const isSemicolonChar = (char: string | undefined): boolean =>
    char === ';' || char === '；';

export const isSeparatorChar = (char: string | undefined): boolean =>
    char !== undefined && (canonicalPunctuation(char) === ',' || isSemicolonChar(char));

export const isKeyValueSeparatorAt = (input: string, index: number): boolean => {
    const char = input[index];
    if (char === undefined) return false;
    if (canonicalPunctuation(char) === ':') return true;
    return (char === '=' || char === '＝') && input[index + 1] !== '=' && input[index + 1] !== '>';
};

export const EXTENDED_VALUE_LITERALS = [
    'true', 'false', 'null', 'undefined',
    'None', 'nil', 'NULL', 'nullptr',
    'True', 'False', 'TRUE', 'FALSE',
    'NaN', 'nan', 'Infinity', 'Inf', 'inf',
] as const;

export const BOOLEAN_VALUE_PATTERN = /^(?:true|false|True|False|TRUE|FALSE)$/;
export const NULLISH_VALUE_PATTERN = /^(?:null|undefined|None|nil|NULL|nullptr)$/;
export const VALUE_KEYWORD_PREFIX_PATTERN = /^(?:true|false|null|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE|NaN|nan|Infinity|Inf|inf)\b/;
export const COMPLETE_PRIMITIVE_PATTERN = /^(?:true|false|null|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE|[+-]?(?:NaN|nan|Infinity|Inf|inf|0[xX][\da-fA-F]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?))$/;
export const STRICT_PRIMITIVE_PATTERN = /^(?:true|false|null|undefined|None|nil|NULL|nullptr|True|False|TRUE|FALSE|[+-]?(?:NaN|nan|Infinity|Inf|inf|0[xX][\da-fA-F]+|(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?))$/;
