import { getJsonConvertErrorDetail, JsonConvertError, type JsonConvertErrorCode } from './convertError';
import { convertCookieToJson } from './cookieToJson';
import { convertJsonToCpp } from './jsonToCpp';
import { convertJsonToGo } from './jsonToGo';
import { convertJsonToJava } from './jsonToJava';
import { convertJsonToPython } from './jsonToPython';
import { convertJsonToToml } from './jsonToToml';
import { convertJsonToTypeScript } from './jsonToTypeScript';
import { convertJsonToXml } from './jsonToXml';

export { JsonConvertError, type JsonConvertErrorCode };

// JSON 转 YAML（使用 js-yaml 库）
export const convertToYAML = async (obj: unknown): Promise<string> => {
    try {
        const yaml = await import('js-yaml');
        return yaml.dump(obj, {
            indent: 2,
            lineWidth: -1, // 不换行
            quotingType: '"', // 使用双引号
            forceQuotes: typeof obj === 'string' && /^\s/.test(obj), // 普通多行文本用块样式；根前导空白避免显式缩进歧义
            skipInvalid: false, // 不静默丢弃无法表示的字段或值
            sortKeys: false, // 保持键的原始顺序
        });
    } catch (error) {
        throw new JsonConvertError('CONVERT_YAML_FAILED', getJsonConvertErrorDetail(error));
    }
};

// JSON 转 TOML（本地轻量 stringify，避免把完整 TOML 第三方库拉进首屏转换包）
export const convertToTOML = async (obj: unknown): Promise<string> => {
    try {
        return convertJsonToToml(obj);
    } catch (error) {
        throw new JsonConvertError('CONVERT_TOML_FAILED', getJsonConvertErrorDetail(error));
    }
};

// JSON 转 XML（本地轻量 stringify，避免引入完整 XML 构建库造成浏览器兼容告警与额外依赖）
export const convertToXML = async (obj: unknown, rootName: string = 'root'): Promise<string> => {
    try {
        return convertJsonToXml(obj, rootName);
    } catch (error) {
        throw new JsonConvertError('CONVERT_XML_FAILED', getJsonConvertErrorDetail(error));
    }
};

// JSON 转 Go：按位置合并样本，保留数字、空值和字段存在性。
export const convertToGo = (obj: unknown): string => {
    try {
        return convertJsonToGo(obj);
    } catch (error) {
        throw new JsonConvertError('CONVERT_GO_FAILED', getJsonConvertErrorDetail(error));
    }
};

// JSON 转 Java：推断嵌套静态类与 Jackson @JsonProperty 注解。
export const convertToJava = (obj: unknown): string => {
    try {
        return convertJsonToJava(obj);
    } catch (error) {
        throw new JsonConvertError('CONVERT_JAVA_FAILED', getJsonConvertErrorDetail(error));
    }
};

// JSON 转 Python：推断 dataclass 与类型注解。
export const convertToPython = (obj: unknown): string => {
    try {
        return convertJsonToPython(obj);
    } catch (error) {
        throw new JsonConvertError('CONVERT_PYTHON_FAILED', getJsonConvertErrorDetail(error));
    }
};

// JSON 转 C++：推断 C++17 STL 结构体与安全前向引用/智能指针。
export const convertToCpp = (obj: unknown): string => {
    try {
        return convertJsonToCpp(obj);
    } catch (error) {
        throw new JsonConvertError('CONVERT_CPP_FAILED', getJsonConvertErrorDetail(error));
    }
};

// JSON 转 TypeScript（合并对象样本，推断 interface / type / Record / Array）
export const convertToTypeScript = (obj: unknown): string => {
    try {
        return convertJsonToTypeScript(obj);
    } catch (error) {
        throw new JsonConvertError('CONVERT_TYPESCRIPT_FAILED', getJsonConvertErrorDetail(error));
    }
};

// Cookie 转 JSON
export const cookieToJSON = (cookieStr: string, indentSize: number = 2): string => {
    try {
        return convertCookieToJson(cookieStr, indentSize);
    } catch (error: unknown) {
        if (error instanceof JsonConvertError) {
            throw error;
        }
        throw new JsonConvertError('COOKIE_INVALID_FORMAT', getJsonConvertErrorDetail(error));
    }
};
