import { IDENTIFIER_CONTINUE, IDENTIFIER_START, VALUE_KEYWORD_PREFIX_PATTERN } from './repairLexicon';

type Frame = {
    end: '}' | ']';
    state: 'key' | 'colon' | 'value' | 'separator';
    canCloseEmpty: boolean;
};

const whitespace = (char: string): boolean => char === ' ' || char === '\t' || char === '\r' || char === '\n';
const numberToken = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const simpleEscapes: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

function skipWhitespace(input: string, index: number): number {
    while (whitespace(input[index])) index++;
    return index;
}

function stringEnd(input: string, start: number): number | undefined {
    for (let index = start + 1; index < input.length; index++) {
        if (input[index] === '\\') { index++; continue; }
        if (input[index] === '"') return index + 1;
    }
    return undefined;
}

function skipCompatibleTrivia(input: string, start: number): number {
    let index = start;
    while (index < input.length) {
        if (/\s/.test(input[index])) { index++; continue; }
        if (input[index] === '#' || input.startsWith('//', index)) {
            while (index < input.length && !/[\n\r\u2028\u2029]/.test(input[index])) index++;
            continue;
        }
        if (input.startsWith('/*', index)) {
            const end = input.indexOf('*/', index + 2);
            if (end < 0) return input.length;
            index = end + 2;
            continue;
        }
        break;
    }
    return index;
}

function identifierCharacter(input: string, index: number): { char: string; end: number } | undefined {
    if (input[index] === '\\') {
        if (input[index + 1] !== 'u' || !/^[0-9a-fA-F]{4}$/.test(input.slice(index + 2, index + 6))) return undefined;
        return { char: String.fromCharCode(parseInt(input.slice(index + 2, index + 6), 16)), end: index + 6 };
    }
    const point = input.codePointAt(index);
    if (point === undefined) return undefined;
    const char = String.fromCodePoint(point);
    return { char, end: index + char.length };
}

function looksLikeCompatibleToken(input: string, start: number): boolean {
    let character = identifierCharacter(input, start);
    if (!character || !IDENTIFIER_START.test(character.char)) return false;
    let index = character.end;
    while ((character = identifierCharacter(input, index)) && IDENTIFIER_CONTINUE.test(character.char)) index = character.end;
    const next = skipCompatibleTrivia(input, index);
    // 普通闭合之后出现的裸键、裸值或包装调用属于外层修复语法，
    // 绝不能将这类 token 并入内层字符串。
    return next === input.length || ':,]}('.includes(input[next]);
}

function looksLikeOuterEnd(input: string, end: number): boolean {
    // 调用方的兼容解析器比严格 JSON 接受更多琐碎语法（trivia）。这类 trivia
    // 必须能保护既有的闭合引号，即便该辅助函数稍后会拒绝整份非严格文档，
    // 也不会将其移入字符串内部。
    let next = end;
    while (next < input.length && /\s/.test(input[next])) next++;
    if (input[next] === '#' || input.startsWith('//', next) || input.startsWith('/*', next)) return true;
    const char = input[next];
    // 在查找内嵌 JSON 前先保护现有字符串。否则即使是完整的
    // 内/外层解析也可能把 ["[", true, "]", damagedPayload] 错误合并。
    return next === input.length || char === ',' || char === '}' || char === ']'
        || char === ':' || char === ';' || char === '/' || char === '"' || char === "'" || char === '“' || char === '‘' || char === '{' || char === '['
        || /[\d+\-]/.test(char || '') || (char === '.' && /\d/.test(input[next + 1] || ''))
        || VALUE_KEYWORD_PREFIX_PATTERN.test(input.slice(next, next + 12))
        || looksLikeCompatibleToken(input, next);
}

/** 读取一个 OUTER 转义，所得字符归属于内层 JSON 词法分析器。 */
function decodedCharacter(input: string, index: number): { char: string; end: number } | undefined {
    const char = input[index];
    if (char !== '\\') return { char, end: index + 1 };
    const escaped = input[index + 1];
    if (Object.prototype.hasOwnProperty.call(simpleEscapes, escaped)) return { char: simpleEscapes[escaped], end: index + 2 };
    if (escaped === 'u' && /^[0-9a-fA-F]{4}$/.test(input.slice(index + 2, index + 6))) {
        return { char: String.fromCharCode(parseInt(input.slice(index + 2, index + 6), 16)), end: index + 6 };
    }
    return undefined;
}

function insertEscapes(input: string, positions: number[], start: number, end: number): string {
    const parts: string[] = [];
    for (const position of positions) {
        parts.push(input.slice(start, position), '\\');
        start = position;
    }
    parts.push(input.slice(start, end));
    return parts.join('');
}

function parsesStrictJson(input: string): boolean {
    try { JSON.parse(input); return true; }
    catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return false;
    }
}

function embeddedString(input: string, start: number): { end: number; positions: number[] } | undefined {
    const containers: string[] = [];
    const positions: number[] = [];
    let index = start + 1, started = false, inString = false, innerEscape = false;
    while (index < input.length) {
        const decoded = decodedCharacter(input, index);
        if (!decoded) return undefined;
        const { char, end } = decoded;
        if (!started) {
            if (whitespace(char)) { index = end; continue; }
            if (char !== '{' && char !== '[') return undefined;
            started = true;
        }
        if (input[index] === '"') {
            // 内层字符串末尾首个缺失的转义，也可能是真正的外层结尾且后跟同级字段，
            // 因此不要贸然推断该边界。
            if (!positions.length && inString) return undefined;
            positions.push(index);
        }
        if (inString) {
            if (innerEscape) innerEscape = false;
            else if (char === '\\') innerEscape = true;
            else if (char === '"') inString = false;
        } else if (char === '"') inString = true;
        else if (char === '{' || char === '[') containers.push(char);
        else if (char === '}' || char === ']') {
            if (containers.pop() !== (char === '}' ? '{' : '[')) return undefined;
            if (!containers.length) {
                // 首个完整容器必须结束该外层值；
                // 绝不向后搜索更晚的闭合符或丢弃后缀来强行通过解析。
                index = end;
                while (index < input.length && input[index] !== '"') {
                    const trailing = decodedCharacter(input, index);
                    if (!trailing || !whitespace(trailing.char)) return undefined;
                    index = trailing.end;
                }
                if (input[index] !== '"' || !positions.length) return undefined;
                const outerEnd = index + 1;
                const literal = insertEscapes(input, positions, start, outerEnd);
                let inner: string;
                try { inner = JSON.parse(literal); }
                catch (error) {
                    if (!(error instanceof SyntaxError)) throw error;
                    return undefined;
                }
                // 仅用于校验：重新序列化会改变空白符、大数字、
                // 重复键以及负载自身的编码层。
                if (!parsesStrictJson(inner)) return undefined;
                return { end: outerEnd, positions };
            }
        }
        index = end;
    }
    return undefined;
}

/**
 * 仅在严格外层对象/数组中完整 JSON 容器字符串值内补全缺失的引号转义。
 * 其余所有 token 与既有转义均原样保留。
 * 若容器语法或任意外层 token 不明确，则拒绝整组编辑。
 * 该辅助函数仅在现有兼容解析器失败后才被调用。
 */
export function findEmbeddedJsonStringRepair(input: string): string | undefined {
    const stack: Frame[] = [];
    const positions: number[] = [];
    let index = skipWhitespace(input, 0), rootFinished = false;
    if (input[index] !== '{' && input[index] !== '[') return undefined;
    const finishValue = (): void => {
        const parent = stack[stack.length - 1];
        if (parent) parent.state = 'separator';
        else rootFinished = true;
    };
    while (index < input.length) {
        index = skipWhitespace(input, index);
        if (index === input.length) break;
        const frame = stack[stack.length - 1];
        const char = input[index];
        if (rootFinished) return undefined;
        if (frame && char === frame.end) {
            const emptyStart = frame.canCloseEmpty && frame.state === (frame.end === '}' ? 'key' : 'value');
            if (frame.state !== 'separator' && !emptyStart) return undefined;
            stack.pop(); index++;
            finishValue();
            continue;
        }
        if (frame?.state === 'separator') {
            if (char !== ',') return undefined;
            frame.state = frame.end === '}' ? 'key' : 'value';
            frame.canCloseEmpty = false;
            index++;
            continue;
        }
        if (frame?.state === 'key') {
            if (char !== '"') return undefined;
            const end = stringEnd(input, index);
            if (end === undefined) return undefined;
            index = end;
            frame.state = 'colon';
            continue;
        }
        if (frame?.state === 'colon') {
            if (char !== ':') return undefined;
            frame.state = 'value'; index++;
            continue;
        }
        if (char === '{' || char === '[') {
            stack.push({ end: char === '{' ? '}' : ']', state: char === '{' ? 'key' : 'value', canCloseEmpty: true });
            index++;
            continue;
        }
        if (!frame) return undefined;
        if (char === '"') {
            const ordinaryEnd = stringEnd(input, index);
            if (ordinaryEnd === undefined) return undefined;
            if (looksLikeOuterEnd(input, ordinaryEnd)) index = ordinaryEnd;
            else {
                const repair = embeddedString(input, index);
                if (!repair) return undefined;
                // 大型负载包含的引号编辑数可能超过 JS 调用的参数数量上限；
                // 改为逐项追加，而非使用展开运算符。
                for (const position of repair.positions) positions.push(position);
                index = repair.end;
            }
        } else {
            numberToken.lastIndex = index;
            const number = numberToken.exec(input)?.[0];
            const literal = number ?? (input.startsWith('true', index) ? 'true' : input.startsWith('false', index) ? 'false' : input.startsWith('null', index) ? 'null' : undefined);
            if (literal === undefined) return undefined;
            index += literal.length;
        }
        finishValue();
    }
    if (!rootFinished || stack.length || !positions.length) return undefined;
    const candidate = insertEscapes(input, positions, 0, input.length);
    return parsesStrictJson(candidate) ? candidate : undefined;
}
