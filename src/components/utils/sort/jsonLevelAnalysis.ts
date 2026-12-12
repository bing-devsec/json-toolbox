import { parseJsonInput } from '../jsonEngine/service';
import type { JsonFormatterOptions } from '../jsonEngine/types';

import { calculateMaxLevel, JSON_MAX_NESTING_LEVEL } from './jsonStructure';

export { JSON_MAX_NESTING_LEVEL };

const WORKER_MIN_CHARS = 512 * 1024;
const WORKER_MIN_LINES = 10000;
const STRUCTURAL_SCAN_MIN_CHARS = 10 * 1024 * 1024;
export const LEVEL_ANALYSIS_TRANSFERABLE_MIN_CHARS = 8 * 1024 * 1024;

type JsonLevelAnalysisMode = 'compatible' | 'structural';

export interface JsonLevelAnalysisRequest {
    id: number;
    input?: string;
    inputBuffer?: ArrayBuffer;
    mode: JsonLevelAnalysisMode;
    options?: JsonFormatterOptions;
}

export interface JsonLevelAnalysisResponse {
    id: number;
    level?: number;
    error?: string;
}

export const getJsonLevelAnalysisPlan = (chars: number, lines: number) => ({
    useWorker: chars >= WORKER_MIN_CHARS || lines >= WORKER_MIN_LINES,
    mode: (chars > STRUCTURAL_SCAN_MIN_CHARS ? 'structural' : 'compatible') as JsonLevelAnalysisMode,
    delay: chars >= WORKER_MIN_CHARS || lines >= WORKER_MIN_LINES ? 800 : 150,
});

export const cleanJsonLevelAnalysisInput = (input: string) => input.replace(/[\u0000-\u0008\u000B-\u000C\u000E-\u0019]+/g, '');

/** The pre-existing lexical depth scan is reserved for inputs above 10 MiB. */
const calculateMaxLevelFromJsonLikeText = (input: string): number => {
    let level = 0;
    let maxLevel = 0;
    let inString = false;
    let stringChar = '';
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = 0; i < input.length; i++) {
        const char = input[i];
        const next = input[i + 1] || '';

        if (inLineComment) {
            if (char === '\n') inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (char === '*' && next === '/') { i++; inBlockComment = false; }
            continue;
        }
        if (inString) {
            if (char === '\\' && next) { i++; continue; }
            if (char === stringChar) { inString = false; stringChar = ''; }
            continue;
        }
        if (char === '/' && next === '/') { i++; inLineComment = true; continue; }
        if (char === '/' && next === '*') { i++; inBlockComment = true; continue; }
        if (char === '#') { inLineComment = true; continue; }
        if (char === '"' || char === "'") { inString = true; stringChar = char; continue; }
        if (char === '{' || char === '[') {
            level++;
            if (level > maxLevel) maxLevel = level;
        } else if (char === '}' || char === ']') {
            level--;
            if (level < 0) throw new Error('JSON 结构括号不匹配');
        }
    }
    if (inString) throw new Error('JSON 字符串未闭合');
    if (inBlockComment) throw new Error('JSON 块注释未闭合');
    if (level !== 0) throw new Error('JSON 结构括号不匹配');
    return maxLevel;
};

/** Scan UTF-8 bytes directly in structural mode without allocating an intermediate string. */
const calculateMaxLevelFromJsonLikeBytes = (bytes: Uint8Array): number => {
    let level = 0;
    let maxLevel = 0;
    let inString = false;
    let stringByte = 0;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = 0; i < bytes.length; i++) {
        const byte = bytes[i];
        const next = i + 1 < bytes.length ? bytes[i + 1] : 0;

        if (inLineComment) {
            if (byte === 10) inLineComment = false;
            continue;
        }
        if (inBlockComment) {
            if (byte === 42 && next === 47) { i++; inBlockComment = false; }
            continue;
        }
        if (inString) {
            if (byte === 92 && i + 1 < bytes.length) { i++; continue; }
            if (byte === stringByte) { inString = false; stringByte = 0; }
            continue;
        }
        if (byte === 47 && next === 47) { i++; inLineComment = true; continue; }
        if (byte === 47 && next === 42) { i++; inBlockComment = true; continue; }
        if (byte === 35) { inLineComment = true; continue; }
        if (byte === 34 || byte === 39) { inString = true; stringByte = byte; continue; }
        if (byte === 123 || byte === 91) {
            level++;
            if (level > maxLevel) maxLevel = level;
        } else if (byte === 125 || byte === 93) {
            level--;
            if (level < 0) throw new Error('JSON 结构括号不匹配');
        }
    }
    if (inString) throw new Error('JSON 字符串未闭合');
    if (inBlockComment) throw new Error('JSON 块注释未闭合');
    if (level !== 0) throw new Error('JSON 结构括号不匹配');
    return maxLevel;
};

/** Medium documents retain the same compatible parser and structure semantics as the inline path. */
export const analyzeJsonLevelInput = (input: string, mode: JsonLevelAnalysisMode, options?: JsonFormatterOptions): number => {
    if (mode === 'structural') return calculateMaxLevelFromJsonLikeText(input);
    const parserOptions = options ?? { indentSize: 2, arrayNewLine: true, preserveNumberLiterals: true, encodingMode: false };
    return calculateMaxLevel(parseJsonInput(cleanJsonLevelAnalysisInput(input), parserOptions).data);
};

export const analyzeJsonLevelBytes = (buffer: ArrayBuffer, mode: JsonLevelAnalysisMode, options?: JsonFormatterOptions): number => {
    if (mode === 'structural') return calculateMaxLevelFromJsonLikeBytes(new Uint8Array(buffer));
    let text = new TextDecoder().decode(buffer);
    const level = analyzeJsonLevelInput(text, mode, options);
    text = '';
    return level;
};

export const exceedsJsonNestingLimit = (input: string, options?: JsonFormatterOptions): boolean => {
    const trimmed = input.trim();
    if (!trimmed) return false;
    try {
        const mode: JsonLevelAnalysisMode = trimmed.length > STRUCTURAL_SCAN_MIN_CHARS ? 'structural' : 'compatible';
        return analyzeJsonLevelInput(trimmed, mode, options) > JSON_MAX_NESTING_LEVEL;
    } catch {
        return false;
    }
};
