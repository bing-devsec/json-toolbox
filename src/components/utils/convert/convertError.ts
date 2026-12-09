export type JsonConvertErrorCode =
    | 'CONVERT_YAML_FAILED'
    | 'CONVERT_TOML_FAILED'
    | 'CONVERT_XML_FAILED'
    | 'CONVERT_GO_FAILED'
    | 'CONVERT_TYPESCRIPT_FAILED'
    | 'CONVERT_JAVA_FAILED'
    | 'CONVERT_PYTHON_FAILED'
    | 'CONVERT_CPP_FAILED'
    | 'COOKIE_INPUT_EMPTY'
    | 'COOKIE_INPUT_IS_JSON'
    | 'COOKIE_NO_VALID_PAIRS'
    | 'COOKIE_INVALID_FORMAT';

export class JsonConvertError extends Error {
    code: JsonConvertErrorCode;
    detail?: string;

    constructor(code: JsonConvertErrorCode, detail?: string) {
        super(code);
        this.name = 'JsonConvertError';
        this.code = code;
        this.detail = detail;
    }
}

export const getJsonConvertErrorDetail = (error: unknown): string | undefined => {
    if (error instanceof Error && error.message) return error.message;
    if (typeof error === 'string' && error) return error;
    return undefined;
};
