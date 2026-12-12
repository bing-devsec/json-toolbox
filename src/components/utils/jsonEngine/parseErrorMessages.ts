import type { JsonParseErrorCode } from './types';

interface FormattableJsonParseError {
    parseCode?: JsonParseErrorCode;
    parseToken?: string;
    lineNumber?: number;
    columnNumber?: number;
    message?: string;
}

const formatDetailText = (code: JsonParseErrorCode, token: string | undefined, locale: 'zh' | 'en'): string => {
    const t = token ?? '';
    if (locale === 'en') {
        switch (code) {
            case 'UNTERMINATED_BLOCK_COMMENT': return 'Unterminated block comment /*';
            case 'INVALID_IDENTIFIER_ESCAPE': return 'Invalid escape sequence in unquoted key';
            case 'INCOMPLETE_IDENTIFIER_UNICODE_ESCAPE': return 'Incomplete \\u escape in unquoted key';
            case 'INVALID_IDENTIFIER_UNICODE_ESCAPE': return `Invalid \\u escape in unquoted key: \\u${t}`;
            case 'INVALID_IDENTIFIER_CHAR': return 'Invalid character in unquoted key';
            case 'UNEXPECTED_CHAR': return `Unexpected character '${t}'`;
            case 'INVALID_LITERAL_TOKEN': return 'Invalid literal token';
            case 'LONE_SIGN': return 'Lone + or - sign';
            case 'UNSUPPORTED_SIGNED_LITERAL': return `Unsupported signed literal '${t}'`;
            case 'INCOMPLETE_HEX_NUMBER': return 'Incomplete hexadecimal number';
            case 'INVALID_HEX_NUMBER': return 'Invalid hexadecimal number';
            case 'LEADING_ZERO_NUMBER': return 'Number has an illegal leading zero';
            case 'INVALID_NUMBER_LITERAL': return 'Invalid number literal';
            case 'MISSING_EXPONENT_DIGITS': return 'Missing digits in scientific notation exponent';
            case 'INVALID_NUMBER_SUFFIX': return 'Invalid number suffix';
            case 'UNESCAPED_STRING_NEWLINE': return 'Unescaped newline in string';
            case 'UNTERMINATED_STRING_ESCAPE': return 'Unterminated trailing backslash escape in string';
            case 'UNTERMINATED_STRING': return 'Unterminated string';
            case 'UNKNOWN_KEYWORD': return `Unknown keyword '${t}'`;
            case 'EMPTY_INPUT': return 'Input is empty';
            case 'UNTERMINATED_ARRAY': return 'Unterminated array';
            case 'EXPECTED_ARRAY_SEPARATOR': return `Expected ',' or ']' in array, got '${t}'`;
            case 'UNTERMINATED_OBJECT': return 'Unterminated object';
            case 'MISSING_OBJECT_COLON': return t ? `Missing ':' after object key '${t}'` : "Missing ':' after object key";
            case 'MISSING_OBJECT_VALUE': return t ? `Missing value after object key '${t}'` : 'Missing value after object key';
            case 'EXPECTED_OBJECT_SEPARATOR': return `Expected ',' or '}' after object property, got '${t}'`;
            case 'TRAILING_CONTENT': return `Unexpected trailing content '${t}'`;
        }
    }
    switch (code) {
        case 'UNTERMINATED_BLOCK_COMMENT': return '未闭合的多行注释 /*';
        case 'INVALID_IDENTIFIER_ESCAPE': return '非法的标识符转义';
        case 'INCOMPLETE_IDENTIFIER_UNICODE_ESCAPE': return 'unquoted key 中存在不完整的 \\u 转义';
        case 'INVALID_IDENTIFIER_UNICODE_ESCAPE': return `unquoted key 中存在非法的 \\u 转义: \\u${t}`;
        case 'INVALID_IDENTIFIER_CHAR': return '非法的无引号键名字符';
        case 'UNEXPECTED_CHAR': return `非法的字符 '${t}'`;
        case 'INVALID_LITERAL_TOKEN': return '非法的字面量 token';
        case 'LONE_SIGN': return '孤立的正负号';
        case 'UNSUPPORTED_SIGNED_LITERAL': return `不支持的有符号字面量 '${t}'`;
        case 'INCOMPLETE_HEX_NUMBER': return '不完整的十六进制数字';
        case 'INVALID_HEX_NUMBER': return '非法的十六进制数字';
        case 'LEADING_ZERO_NUMBER': return '数字存在非法前导零';
        case 'INVALID_NUMBER_LITERAL': return '非法的数字字面量';
        case 'MISSING_EXPONENT_DIGITS': return '科学计数法指数缺少数字';
        case 'INVALID_NUMBER_SUFFIX': return '非法的数字后缀';
        case 'UNESCAPED_STRING_NEWLINE': return '字符串中存在未转义的换行符';
        case 'UNTERMINATED_STRING_ESCAPE': return '字符串末尾存在未闭合的反斜杠转义';
        case 'UNTERMINATED_STRING': return '字符串未闭合';
        case 'UNKNOWN_KEYWORD': return `未知关键字 '${t}'`;
        case 'EMPTY_INPUT': return '输入为空';
        case 'UNTERMINATED_ARRAY': return '数组未闭合';
        case 'EXPECTED_ARRAY_SEPARATOR': return `数组中期待 ',' 或 ']'，实际为 '${t}'`;
        case 'UNTERMINATED_OBJECT': return '对象未闭合';
        case 'MISSING_OBJECT_COLON': return t ? `对象键 '${t}' 后缺少 ':'` : "对象键后缺少 ':'";
        case 'MISSING_OBJECT_VALUE': return t ? `对象键 '${t}' 后缺少值` : '对象键后缺少值';
        case 'EXPECTED_OBJECT_SEPARATOR': return `对象属性后期待 ',' 或 '}'，实际为 '${t}'`;
        case 'TRAILING_CONTENT': return `存在多余的尾部内容 '${t}'`;
    }
};

/** 根据结构化解析错误码与行列号生成中英文一致的本地化提示文本。 */
export const formatJsonParseErrorMessage = (error: FormattableJsonParseError, locale: 'zh' | 'en' = 'zh'): string => {
    if (!error.parseCode) return error.message || '';
    const prefix = locale === 'en' ? 'JSON5 parse failed: ' : 'JSON5 解析失败: ';
    const detail = formatDetailText(error.parseCode, error.parseToken, locale);
    const location = typeof error.lineNumber === 'number'
        ? locale === 'en'
            ? ` (line ${error.lineNumber}, column ${error.columnNumber ?? 1})`
            : ` (第 ${error.lineNumber} 行，第 ${error.columnNumber ?? 1} 列)`
        : '';
    return `${prefix}${detail}${location}`;
};
