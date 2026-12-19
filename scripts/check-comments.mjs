import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse as parseSfc } from '@vue/compiler-sfc';
import ts from 'typescript';

const ROOT = process.cwd();
const SCAN_TARGETS = ['src', 'public', 'assets', 'vite.config.ts'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', 'tests', 'scripts', 'fonts', 'icons', '_locales']);
const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.js', '.mjs', '.vue', '.css']);
const SCRIPT_EXTENSIONS = new Set(['.ts', '.mts', '.js', '.mjs']);

const CJK_RE = /[\u4e00-\u9fff]/;
const LATIN_WORD_RE = /[a-zA-Z]{2,}/;
const DIRECTIVE_RE = /^(?:\/\/+|\/\*+|<!--)\s*(?:[@#]__(?:PURE|NO_SIDE_EFFECTS)__|@vite-ignore\b|@ts-(?:expect-error|ignore|nocheck|check)|eslint-(?:disable|enable)|eslint\b|prettier-ignore|vite-|v8\s|istanbul\s|noinspection|webpack|#?region\b|#?endregion\b|<reference\b|Copyright\b|License\b|SPDX-License-Identifier\b)/i;
const PURE_JSDOC_TAG_RE = /^(?:\/\*+|\*)\s*@(?:param|returns?|type|typedef|satisfies|deprecated|template|extends|implements)\s*(?:\{[^}]*\}\s*)?(?:[\w.[\]]+\s*)?(?:\*\/)?$/;
const DIVIDER_RE = /(?:^|\n)\s*(?:\/\/+|\/\*+|\*|<!--)?\s*[-=*#~_]{4,}|[-=*#~_]{4,}\s*(?:\*\/|-->)?\s*(?:$|\n)/;
const TODO_RE = /\b(?:TODO|FIXME|HACK|XXX)\b/;
const DEAD_CODE_SCRIPT_RE = /^\/\/\s*(?:(?:const|let|var)\s+[a-zA-Z_$][\w$]*\s*=|(?:import|export)\s+.*?\bfrom\s+['"]|console\.(?:log|warn|error)\s*\(|await\s+[a-zA-Z_$][\w$.]*\s*\()/;
const DEAD_CODE_HTML_RE = /^<!--\s*<[a-zA-Z][\w-]*(?:\s|>|\/>)/;

/** @typedef {{ line: number; rule: string; text: string }} CommentIssue */
/** @typedef {{ area: 'script' | 'css' | 'html'; style: 'line' | 'block' | 'jsdoc' | 'css' | 'html'; raw: string; line: number }} ExtractedComment */

/** @param {string} relPath */
function normalizeRel(relPath) {
    return relPath.split(path.sep).join('/');
}

/** @param {string} source @param {number} offset */
function countLinesBefore(source, offset) {
    let lines = 0;
    for (let i = 0; i < offset; i++) {
        if (source.charCodeAt(i) === 10) lines++;
    }
    return lines;
}

/** @param {string} [rootDir] */
export function collectProductionCommentFiles(rootDir = ROOT) {
    /** @type {string[]} */
    const out = [];
    /** @param {string} relDir */
    const visitDir = (relDir) => {
        const absDir = path.join(rootDir, relDir);
        for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
            const rel = normalizeRel(path.join(relDir, entry.name));
            if (entry.isDirectory()) {
                if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
                visitDir(rel);
            } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
                out.push(rel);
            }
        }
    };
    for (const target of SCAN_TARGETS) {
        const abs = path.join(rootDir, target);
        if (!fs.existsSync(abs)) continue;
        const stat = fs.statSync(abs);
        if (stat.isFile()) out.push(target);
        else if (stat.isDirectory()) visitDir(target);
    }
    return out.sort();
}

/** @param {string} code @param {string} fileName @param {number} baseLine */
function extractScriptComments(code, fileName, baseLine) {
    const scriptKind = fileName.endsWith('.ts') || fileName.endsWith('.mts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, scriptKind);
    const seen = new Set();
    /** @type {ExtractedComment[]} */
    const items = [];

    /** @param {number} pos @param {number} end @param {ts.CommentKind} kind */
    const addRange = (pos, end, kind) => {
        const key = `${pos}:${end}`;
        if (seen.has(key)) return;
        seen.add(key);
        const raw = code.slice(pos, end);
        const style = kind === ts.SyntaxKind.SingleLineCommentTrivia
            ? 'line'
            : (raw.startsWith('/**') ? 'jsdoc' : 'block');
        const line = baseLine + sf.getLineAndCharacterOfPosition(pos).line;
        items.push({ area: 'script', style, raw, line });
    };

    /** @param {ts.Node} node */
    const visit = (node) => {
        for (const range of ts.getLeadingCommentRanges(code, node.pos) ?? []) addRange(range.pos, range.end, range.kind);
        for (const range of ts.getTrailingCommentRanges(code, node.end) ?? []) addRange(range.pos, range.end, range.kind);
        for (const child of node.getChildren(sf)) visit(child);
    };
    visit(sf);
    if (sf.endOfFileToken) {
        for (const range of ts.getLeadingCommentRanges(code, sf.endOfFileToken.pos) ?? []) addRange(range.pos, range.end, range.kind);
    }
    return items.sort((a, b) => a.line - b.line);
}

/** @param {string} code @param {number} baseLine */
function extractCssComments(code, baseLine) {
    /** @type {ExtractedComment[]} */
    const items = [];
    let quote = '';
    for (let i = 0; i < code.length; i++) {
        const ch = code[i];
        if (quote) {
            if (ch === '\\') { i++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '\'' || ch === '"') {
            quote = ch;
            continue;
        }
        if (ch === '/' && code[i + 1] === '*') {
            const closeIdx = code.indexOf('*/', i + 2);
            if (closeIdx === -1) break;
            const line = baseLine + countLinesBefore(code, i);
            items.push({ area: 'css', style: 'css', raw: code.slice(i, closeIdx + 2), line });
            i = closeIdx + 1;
        }
    }
    return items;
}

/** @param {string} code @param {number} baseLine */
function extractHtmlComments(code, baseLine) {
    /** @type {ExtractedComment[]} */
    const items = [];
    for (const match of code.matchAll(/<!--[\s\S]*?-->/g)) {
        const index = match.index ?? 0;
        const line = baseLine + countLinesBefore(code, index);
        items.push({ area: 'html', style: 'html', raw: match[0], line });
    }
    return items;
}

/** @param {string} raw */
function isDirectiveComment(raw) {
    const trimmed = raw.trim();
    if (DIRECTIVE_RE.test(trimmed)) return true;
    if (/^\/\*\![\s\S]*(?:Copyright\b|License\b|Generated by\b)/i.test(trimmed)) return true;
    const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && line !== '/**' && line !== '*/' && line !== '*');
    if (lines.length > 0 && lines.every((line) => PURE_JSDOC_TAG_RE.test(line))) return true;
    return false;
}

/** @param {string} raw */
function extractCommentProse(raw) {
    const body = raw
        .replace(/^<!--/, '')
        .replace(/-->$/, '')
        .replace(/^\/\*\*?/, '')
        .replace(/\*\/$/, '')
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*(?:\/\/+|\*)\s?/, '').trim())
        .join(' ');
    return body
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/`[^`]*`/g, ' ')
        .replace(/@(?:param|returns?|type|typedef|satisfies|deprecated|see|example|link)\b(?:\s*\{[^}]*\})?/g, ' ')
        .trim();
}

/** @param {ExtractedComment} item */
function checkSpacing(item) {
    const trimmed = item.raw.trim();
    if (item.style === 'line') {
        if (trimmed === '//' || trimmed.startsWith('///')) return false;
        return /^\/\/[^\s/]/.test(trimmed);
    }
    if (item.style === 'html') {
        return /^<!--[^\s!-]/.test(trimmed) || /[^\s-]-->/.test(trimmed);
    }
    if (trimmed === '/**/' || trimmed === '/** */') return false;
    const openFail = item.style === 'jsdoc' ? /^\/\*\*[^\s*]/.test(trimmed) : /^\/\*[^\s*!-]/.test(trimmed);
    const closeFail = /[^\s*-]\*\/$/.test(trimmed);
    return openFail || closeFail;
}

/** @param {ExtractedComment} item */
function inspectComment(item) {
    /** @type {string[]} */
    const rules = [];
    const directive = isDirectiveComment(item.raw);
    if (checkSpacing(item)) rules.push('comment-spacing');
    if (item.area === 'script' && item.style === 'block' && !directive) rules.push('comment-block-in-script');
    if (DIVIDER_RE.test(item.raw)) rules.push('comment-divider');
    if (TODO_RE.test(item.raw)) rules.push('comment-todo');
    if ((item.style === 'line' && DEAD_CODE_SCRIPT_RE.test(item.raw.trim())) || (item.style === 'html' && DEAD_CODE_HTML_RE.test(item.raw.trim()))) {
        rules.push('comment-dead-code');
    }
    if (!directive && !DIVIDER_RE.test(item.raw)) {
        const prose = extractCommentProse(item.raw);
        if (prose && !CJK_RE.test(prose) && LATIN_WORD_RE.test(prose)) rules.push('comment-english');
    }
    return rules;
}

/** @param {string} content @param {string} filePath */
export function auditComments(content, filePath) {
    /** @type {ExtractedComment[]} */
    const extracted = [];
    if (filePath.endsWith('.vue')) {
        const { descriptor } = parseSfc(content, { filename: filePath });
        if (descriptor.template) {
            extracted.push(...extractHtmlComments(descriptor.template.content, descriptor.template.loc.start.line));
        }
        if (descriptor.script) {
            extracted.push(...extractScriptComments(descriptor.script.content, `${filePath}.ts`, descriptor.script.loc.start.line));
        }
        if (descriptor.scriptSetup) {
            extracted.push(...extractScriptComments(descriptor.scriptSetup.content, `${filePath}.ts`, descriptor.scriptSetup.loc.start.line));
        }
        for (const style of descriptor.styles) {
            extracted.push(...extractCssComments(style.content, style.loc.start.line));
        }
    } else if (filePath.endsWith('.css')) {
        extracted.push(...extractCssComments(content, 1));
    } else if (SCRIPT_EXTENSIONS.has(path.extname(filePath))) {
        extracted.push(...extractScriptComments(content, filePath, 1));
    }

    /** @type {CommentIssue[]} */
    const issues = [];
    for (const item of extracted) {
        const rules = inspectComment(item);
        const text = item.raw.split(/\r?\n/)[0].trim().slice(0, 100);
        for (const rule of rules) issues.push({ line: item.line, rule, text });
    }
    return issues.sort((a, b) => a.line - b.line);
}

function main() {
    const args = process.argv.slice(2);
    const jsonMode = args.includes('--json');
    const explicitFiles = args.filter((arg) => arg !== '--json').map(normalizeRel);
    const files = explicitFiles.length > 0 ? explicitFiles : collectProductionCommentFiles(ROOT);

    /** @type {Array<{ file: string; issues: CommentIssue[] }>} */
    const violations = [];
    let issueCount = 0;

    for (const file of files) {
        const abs = path.join(ROOT, file);
        if (!fs.existsSync(abs)) {
            console.error(`[check-comments] File not found: ${file}`);
            process.exit(1);
        }
        const content = fs.readFileSync(abs, 'utf8');
        const issues = auditComments(content, file);
        if (issues.length > 0) {
            violations.push({ file, issues });
            issueCount += issues.length;
        }
    }

    if (jsonMode) {
        console.log(JSON.stringify({ checkedFiles: files.length, issueCount, files: violations }, null, 2));
        process.exit(issueCount > 0 ? 1 : 0);
    }

    if (issueCount > 0) {
        console.error(`[check-comments] Found ${issueCount} violation(s) across ${violations.length} file(s):`);
        for (const entry of violations) {
            for (const issue of entry.issues) {
                console.error(`  - ${entry.file}:${issue.line} (${issue.rule}) ${issue.text}`);
            }
        }
        process.exit(1);
    }

    console.log(`[check-comments] OK (${files.length} files checked).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main();
}
