// JSON 路径解析与读取工具
// 支持点号路径（a.b.c）以及数组语法（a[0]、a[*]）

// 仅匹配完整的轻量路径；未闭合的括号输入交由自动补全处理。
export const isValidJsonPath = (path: string): boolean => !path || /^(?:[^.\[\]]+(?:\[(?:\d+|\*)\])*|(?:\[(?:\d+|\*)\])+)(?:\.[^.\[\]]+(?:\[(?:\d+|\*)\])*)*$/.test(path);

export interface PathPart {
    key: string;
    isArray?: boolean;
    arrayIndex?: number | string;
}

// 解析路径字符串，支持数组语法（如 settings[*] 或 settings[0]）
export const parsePathToParts = (path: string): PathPart[] => {
    if (!isValidJsonPath(path)) throw new Error(`Invalid JSON path: ${path}`);
    const parts: PathPart[] = [];
    let current = '';
    let inBrackets = false;
    let bracketContent = '';

    for (let i = 0; i < path.length; i++) {
        const char = path[i];

        if (char === '[') {
            if (current) {
                parts.push({ key: current });
                current = '';
            }
            inBrackets = true;
            bracketContent = '';
        } else if (char === ']') {
            if (inBrackets) {
                if (bracketContent === '*' || /^\d+$/.test(bracketContent)) {
                    // 方括号仅归属于紧邻的前置属性一次。
                    // 后续方括号作为独立数组步进处理：a[0][1] 必须
                    // 保留两个索引，而不能用 1 覆盖 0。
                    let part = parts[parts.length - 1];
                    if (!part || part.isArray) {
                        part = { key: '' };
                        parts.push(part);
                    }
                    part.isArray = true;
                    part.arrayIndex = bracketContent === '*' ? '*' : parseInt(bracketContent, 10);
                }
                inBrackets = false;
                bracketContent = '';
            }
        } else if (inBrackets) {
            bracketContent += char;
        } else if (char === '.') {
            if (current) {
                parts.push({ key: current });
                current = '';
            }
        } else {
            current += char;
        }
    }

    if (current) {
        parts.push({ key: current });
    }

    return parts;
};

const ownArrayValue = (array: unknown[], index: number): unknown =>
    Object.hasOwn(array, index) ? array[index] ?? null : null;

// 根据路径获取JSON对象中的值
export const getValueByPathParts = (obj: unknown, parts: PathPart[]): unknown => {
    let current: unknown = obj;

    for (const part of parts) {
        if (current === null || current === undefined) {
            return null;
        }

        // 处理根级别的数组访问（key为空，isArray为true）
        if (part.isArray && !part.key && Array.isArray(current)) {
            if (part.arrayIndex === '*') {
                // 通配符，返回第一个元素用于获取下一级key
                current = ownArrayValue(current, 0);
            } else if (typeof part.arrayIndex === 'number') {
                // 具体索引
                current = ownArrayValue(current, part.arrayIndex);
            }
            continue;
        }

        if (part.key) {
            if (typeof current === 'object' && Object.hasOwn(current, part.key)) {
                current = (current as Record<string, unknown>)[part.key];
            } else {
                return null;
            }
        }

        if (part.isArray) {
            if (!Array.isArray(current)) return null;
            // 如果是数组，根据arrayIndex返回对应元素
            if (part.arrayIndex === '*') {
                // 通配符，返回第一个元素用于获取下一级key
                current = ownArrayValue(current, 0);
            } else if (typeof part.arrayIndex === 'number') {
                // 具体索引
                current = ownArrayValue(current, part.arrayIndex);
            }
        }
    }

    return current;
};
