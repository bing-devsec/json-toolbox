export type JsonPrimitive = string | number | boolean | null;

export type JsonArray = JsonValue[];

export interface JsonObject {
    [key: string]: JsonValue;
}

export type JsonValue = JsonPrimitive | JsonObject | JsonArray;

export interface JsonParseResult {
    data: unknown;
    escapeMap: Map<string, string>;
    originalString?: string;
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

export class JsonInputParseError extends SyntaxError {
    constructor(message: string) { super(message); this.name = 'JsonInputParseError'; }
}
