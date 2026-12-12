type JsonPrimitive = string | number | boolean | null;

type JsonArray = JsonValue[];

export interface JsonObject {
    [key: string]: JsonValue;
}

type JsonValue = JsonPrimitive | JsonObject | JsonArray;

export interface JsonParseResult {
    data: unknown;
    escapeMap: Map<string, string>;
}

export interface JsonFormatterOptions {
    indentSize: number;
    arrayNewLine: boolean;
    preserveNumberLiterals: boolean;
    encodingMode?: boolean;
}

export interface JsonFormatResult extends JsonParseResult {
    formatted: string;
}

export type JsonParseErrorCode =
    | 'UNTERMINATED_BLOCK_COMMENT'
    | 'INVALID_IDENTIFIER_ESCAPE'
    | 'INCOMPLETE_IDENTIFIER_UNICODE_ESCAPE'
    | 'INVALID_IDENTIFIER_UNICODE_ESCAPE'
    | 'INVALID_IDENTIFIER_CHAR'
    | 'UNEXPECTED_CHAR'
    | 'INVALID_LITERAL_TOKEN'
    | 'LONE_SIGN'
    | 'UNSUPPORTED_SIGNED_LITERAL'
    | 'INCOMPLETE_HEX_NUMBER'
    | 'INVALID_HEX_NUMBER'
    | 'LEADING_ZERO_NUMBER'
    | 'INVALID_NUMBER_LITERAL'
    | 'MISSING_EXPONENT_DIGITS'
    | 'INVALID_NUMBER_SUFFIX'
    | 'UNESCAPED_STRING_NEWLINE'
    | 'UNTERMINATED_STRING_ESCAPE'
    | 'UNTERMINATED_STRING'
    | 'UNKNOWN_KEYWORD'
    | 'EMPTY_INPUT'
    | 'UNTERMINATED_ARRAY'
    | 'EXPECTED_ARRAY_SEPARATOR'
    | 'UNTERMINATED_OBJECT'
    | 'MISSING_OBJECT_COLON'
    | 'MISSING_OBJECT_VALUE'
    | 'EXPECTED_OBJECT_SEPARATOR'
    | 'TRAILING_CONTENT';

export interface JsonParseErrorDetail {
    code: JsonParseErrorCode;
    token?: string;
}

export interface JsonParseErrorLocation {
    lineNumber: number;
    columnNumber: number;
    offset: number;
}

export class JsonInputParseError extends SyntaxError {
    readonly lineNumber?: number;
    readonly columnNumber?: number;
    readonly offset?: number;
    readonly parseCode?: JsonParseErrorCode;
    readonly parseToken?: string;

    constructor(message: string, location?: JsonParseErrorLocation, detail?: JsonParseErrorDetail) {
        super(message);
        this.name = 'JsonInputParseError';
        if (location) {
            this.lineNumber = location.lineNumber;
            this.columnNumber = location.columnNumber;
            this.offset = location.offset;
        }
        if (detail) {
            this.parseCode = detail.code;
            this.parseToken = detail.token;
        }
    }
}
