import { createChunkedArray, isChunkedArray } from './chunkedArray';

const MAX_LOCAL_INSERT = 8192;

interface LineTokensStoreLike {
    _lineTokens: unknown[];
    _len: number;
    _insertLines: (at: number, count: number) => void;
    _ensureLine: (lineIndex: number) => void;
}

interface LineEndStatesStoreLike {
    _store: unknown[];
    _default: unknown;
    replace: (at: number, removed: number, added: number) => void;
    insert: (at: number, count: number) => void;
    set: (index: number, value: unknown) => void;
}

export interface LargeEditorGrammarLike {
    _tokens?: LineTokensStoreLike;
    _tokenizer?: {
        store?: {
            _tokenizationStateStore?: {
                _lineEndStates?: LineEndStatesStoreLike;
            };
        };
    };
}

/** 适配 Monaco 0.52 的稠密 token 缓存，同时保持其默认值与编辑语义不变。 */
export const optimizeLargeEditorTokenCaches = (grammar: LargeEditorGrammarLike | null | undefined, adapted: WeakSet<object>) => {
    const tokens = grammar?._tokens;
    const supportsTokens = tokens && Array.isArray(tokens._lineTokens) && typeof tokens._len === 'number'
        && typeof tokens._insertLines === 'function' && typeof tokens._ensureLine === 'function';
    // flush() 和大规模原生插入可能会在已适配的存储上替换底层数组。
    if (supportsTokens && !isChunkedArray(tokens._lineTokens)) {
        tokens._lineTokens = createChunkedArray(tokens._lineTokens, null);
    }
    if (supportsTokens && !adapted.has(tokens)) {
        adapted.add(tokens);
        const insertLines = tokens._insertLines;
        const ensureLine = tokens._ensureLine;
        tokens._insertLines = function (at: number, count: number) {
            if (count > MAX_LOCAL_INSERT) return insertLines.call(this, at, count);
            this._lineTokens.splice(at, 0, ...Array(count).fill(null));
            this._len += count;
        };
        tokens._ensureLine = function (lineIndex: number) {
            if (!isChunkedArray(this._lineTokens) || !Number.isInteger(lineIndex) || lineIndex < 0
                || this._lineTokens.length !== this._len) return ensureLine.call(this, lineIndex);
            if (lineIndex >= this._len) {
                // Monaco 通常会逐索引填充这段空隙；在大型数组被折叠后，
                // 访问远处的可见行否则可能触发上百万次 Proxy 写入。
                this._lineTokens.length = lineIndex + 1;
                this._len = lineIndex + 1;
            }
        };
    }

    const states = grammar?._tokenizer?.store?._tokenizationStateStore?._lineEndStates;
    const supportsStates = states && Array.isArray(states._store) && '_default' in states
        && typeof states.replace === 'function' && typeof states.insert === 'function' && typeof states.set === 'function';
    if (supportsStates && !isChunkedArray(states._store)) {
        states._store = createChunkedArray(states._store, states._default);
    }
    if (!supportsStates || adapted.has(states)) return;
    adapted.add(states);
    const replace = states.replace;
    const insert = states.insert;
    const set = states.set;
    states.replace = function (at: number, removed: number, added: number) {
        if (added > MAX_LOCAL_INSERT) return replace.call(this, at, removed, added);
        if (at < this._store.length) this._store.splice(at, removed, ...Array(added).fill(this._default));
    };
    states.insert = function (at: number, count: number) {
        if (count > MAX_LOCAL_INSERT) return insert.call(this, at, count);
        if (at < this._store.length) this._store.splice(at, 0, ...Array(count).fill(this._default));
    };
    states.set = function (index: number, value: unknown) {
        if (!isChunkedArray(this._store) || !Number.isInteger(index) || index < 0) return set.call(this, index, value);
        // ChunkedArray.set 会先用 _default 批量填充间隙（包括目标索引），再写入目标值。
        this._store[index] = value;
    };
};
