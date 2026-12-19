import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse as parseSfc } from '@vue/compiler-sfc';
import postcss from 'postcss';

const ROOT = process.cwd();
const SCAN_TARGETS = ['assets', 'components', 'pages', 'layouts', 'utils', 'app', 'app.vue', 'error.vue', 'src'];
const SKIP_DIRS = new Set(['node_modules', '.nuxt', '.output', 'dist', '.git']);
const GENERATED_ICON_CSS_RE = /(?:^|\/)icons\/codicon-[^/]+\.svg\.css$/;
const IMPORTANT_ALLOWLIST_RE = /(?:^|\/)(?:assets\/overlay-scrollbars-custom\.css|components\/workbench\/styles\/(?:normalPane|shell)\.css)$/;
const INDENT_UNIT = '    ';

function walkStyleTargets(rootDir = ROOT) {
    const out = [];
    const visitDir = (relDir) => {
        const absDir = path.join(rootDir, relDir);
        for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (SKIP_DIRS.has(entry.name)) continue;
                visitDir(path.join(relDir, entry.name));
            } else if (entry.name.endsWith('.css') || entry.name.endsWith('.vue')) {
                out.push(path.join(relDir, entry.name).split(path.sep).join('/'));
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

function discoverExternalScopedCssFiles(files, rootDir = ROOT) {
    const scopedCss = new Set();
    for (const file of files) {
        if (!file.endsWith('.vue')) continue;
        const abs = path.join(rootDir, file);
        const source = fs.readFileSync(abs, 'utf8');
        const { descriptor } = parseSfc(source, { filename: file });
        for (const block of descriptor.styles) {
            if (block.scoped && block.src) {
                const resolved = path.resolve(path.dirname(abs), block.src);
                const rel = path.relative(rootDir, resolved).split(path.sep).join('/');
                scopedCss.add(rel);
            }
        }
    }
    return scopedCss;
}

export function splitTopLevelSelectors(selectorText) {
    const parts = [];
    let current = '';
    let parenDepth = 0;
    let bracketDepth = 0;
    let quote = '';

    for (let i = 0; i < selectorText.length; i++) {
        const ch = selectorText[i];
        if (quote) {
            current += ch;
            if (ch === '\\' && i + 1 < selectorText.length) {
                current += selectorText[++i];
            } else if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            current += ch;
            continue;
        }
        if (ch === '(') parenDepth++;
        else if (ch === ')' && parenDepth > 0) parenDepth--;
        else if (ch === '[') bracketDepth++;
        else if (ch === ']' && bracketDepth > 0) bracketDepth--;

        if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
            const normalized = normalizeSingleSelector(current);
            if (normalized) parts.push(normalized);
            current = '';
        } else {
            current += ch;
        }
    }
    const tail = normalizeSingleSelector(current);
    if (tail) parts.push(tail);
    return parts;
}

function normalizeSingleSelector(rawSelector) {
    let out = '';
    let quote = '';
    let prevWasSpace = false;

    const trimmed = rawSelector.trim();
    for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (quote) {
            out += ch;
            if (ch === '\\' && i + 1 < trimmed.length) {
                out += trimmed[++i];
            } else if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            out += ch;
            prevWasSpace = false;
            continue;
        }
        if (/\s/.test(ch)) {
            if (!prevWasSpace && out.length > 0 && !out.endsWith('(')) {
                out += ' ';
                prevWasSpace = true;
            }
            continue;
        }
        if ((ch === ')' || ch === ',') && out.endsWith(' ')) {
            out = out.slice(0, -1);
        }
        out += ch;
        prevWasSpace = false;
        if (ch === ',') {
            let nextIdx = i + 1;
            while (nextIdx < trimmed.length && /\s/.test(trimmed[nextIdx])) nextIdx++;
            if (nextIdx < trimmed.length) {
                out += ' ';
                prevWasSpace = true;
            }
            i = nextIdx - 1;
        }
    }
    return out.trim();
}

function normalizeWhitespaceOutsideStrings(raw) {
    let out = '';
    let quote = '';
    let prevWasSpace = false;
    const trimmed = raw.trim();

    for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (quote) {
            out += ch;
            if (ch === '\\' && i + 1 < trimmed.length) {
                out += trimmed[++i];
            } else if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            out += ch;
            prevWasSpace = false;
            continue;
        }
        if (/\s/.test(ch)) {
            if (!prevWasSpace) {
                out += ' ';
                prevWasSpace = true;
            }
            continue;
        }
        out += ch;
        prevWasSpace = false;
    }
    return out.trim();
}

const EXACT_GROUP_2 = new Set([
    'content', 'position', 'inset', 'top', 'right', 'bottom', 'left', 'z-index', 'float', 'clear', 'isolation',
]);
const EXACT_GROUP_3 = new Set([
    'display', 'visibility', 'order', 'gap', 'row-gap', 'column-gap', 'columns',
]);
const PREFIX_GROUP_3 = [
    'flex', 'grid', 'align-', 'justify-', 'place-', 'column-',
];
const EXACT_GROUP_4 = new Set([
    'box-sizing', 'aspect-ratio', 'width', 'min-width', 'max-width', 'height', 'min-height', 'max-height',
    'inline-size', 'min-inline-size', 'max-inline-size', 'block-size', 'min-block-size', 'max-block-size',
    'overflow', 'overflow-x', 'overflow-y', 'overflow-block', 'overflow-inline', 'overflow-clip-margin',
    'content-visibility', 'object-fit', 'object-position', 'table-layout', 'border-collapse', 'border-spacing',
    'empty-cells', 'caption-side', 'resize',
]);
const PREFIX_GROUP_4 = [
    'margin', 'padding', 'overscroll-behavior', 'contain', 'container',
];
const EXACT_GROUP_5 = new Set([
    'osx-font-smoothing', 'line-height', 'line-clamp', 'box-orient', 'letter-spacing', 'word-spacing',
    'word-break', 'word-wrap', 'overflow-wrap', 'hyphens', 'tab-size', 'vertical-align', 'quotes',
    'direction', 'unicode-bidi', 'writing-mode',
]);
const PREFIX_GROUP_5 = ['font', 'text-', 'white-space', 'list-style', 'counter-'];
const EXACT_GROUP_6 = new Set([
    'color', 'color-scheme', 'forced-color-adjust', 'print-color-adjust', 'accent-color', 'caret-color',
    'box-shadow', 'mix-blend-mode', 'opacity', 'filter', 'backdrop-filter', 'clip-path', 'clip',
    'stop-color', 'stop-opacity', 'vector-effect', 'paint-order', 'shape-rendering',
]);
const PREFIX_GROUP_6 = ['background', 'border', 'outline', 'mask', 'fill', 'stroke', 'text-fill-', 'text-stroke'];
const EXACT_GROUP_7 = new Set([
    'cursor', 'pointer-events', 'touch-action', 'user-select', 'appearance', 'tap-highlight-color',
    'translate', 'rotate', 'scale', 'backface-visibility', 'will-change', 'zoom',
]);
const PREFIX_GROUP_7 = ['scrollbar-', 'scroll-', 'transform', 'perspective', 'transition', 'animation'];

export function getPropertyGroup(prop) {
    if (prop.startsWith('--')) return 0;
    const unprefixed = prop.toLowerCase().replace(/^-(?:webkit|moz|ms|o)-/, '');
    if (unprefixed === 'all' || unprefixed === 'composes') return 1;
    if (EXACT_GROUP_2.has(unprefixed) || unprefixed.startsWith('inset-')) return 2;
    if (EXACT_GROUP_3.has(unprefixed) || PREFIX_GROUP_3.some((p) => unprefixed === p || unprefixed.startsWith(p))) return 3;
    if (EXACT_GROUP_4.has(unprefixed) || PREFIX_GROUP_4.some((p) => unprefixed === p || unprefixed.startsWith(p))) return 4;
    if (PREFIX_GROUP_6.some((p) => (p === 'text-fill-' || p === 'text-stroke') && unprefixed.startsWith(p))) return 6;
    if (EXACT_GROUP_5.has(unprefixed) || PREFIX_GROUP_5.some((p) => unprefixed === p || unprefixed.startsWith(p))) return 5;
    if (EXACT_GROUP_6.has(unprefixed) || PREFIX_GROUP_6.some((p) => unprefixed === p || unprefixed.startsWith(p))) return 6;
    if (EXACT_GROUP_7.has(unprefixed) || PREFIX_GROUP_7.some((p) => unprefixed === p || unprefixed.startsWith(p))) return 7;
    return 8;
}

function formatCommentNode(node, indent) {
    const raw = node.text;
    if (!raw.includes('\n')) {
        return `${indent}/* ${raw.trim()} */`;
    }
    const lines = raw.split('\n');
    const formattedLines = lines.map((line, index) => {
        const trimmed = line.trim();
        if (index === 0) return trimmed ? `${indent}/* ${trimmed}` : `${indent}/*`;
        if (trimmed.startsWith('*')) return `${indent} ${trimmed}`;
        return trimmed ? `${indent} * ${trimmed}` : `${indent} *`;
    });
    const last = formattedLines[formattedLines.length - 1];
    if (last.trim() === '*') {
        formattedLines[formattedLines.length - 1] = `${indent} */`;
    } else {
        formattedLines.push(`${indent} */`);
    }
    return formattedLines.join('\n');
}

function formatDeclNode(decl, indent) {
    const prop = decl.prop.startsWith('--') ? decl.prop : decl.prop.toLowerCase();
    const val = normalizeWhitespaceOutsideStrings(decl.value);
    const bang = decl.important ? ' !important' : '';
    return `${indent}${prop}: ${val}${bang};`;
}

function sortAndFormatRuleBody(nodes, depth) {
    const indent = INDENT_UNIT.repeat(depth);
    const segments = [];
    let pendingComments = [];
    let declUnits = [];

    const flushDeclUnits = () => {
        if (declUnits.length === 0) return;
        const sorted = [...declUnits].sort((a, b) => (a.group - b.group) || (a.index - b.index));
        for (const unit of sorted) {
            for (const c of unit.comments) {
                segments.push({ kind: 'decl-comment', text: formatCommentNode(c, indent) });
            }
            segments.push({ kind: 'decl', text: formatDeclNode(unit.decl, indent) });
        }
        declUnits = [];
    };

    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node.type === 'comment') {
            pendingComments.push(node);
            continue;
        }
        if (node.type === 'decl') {
            declUnits.push({
                comments: pendingComments,
                decl: node,
                group: getPropertyGroup(node.prop),
                index: declUnits.length,
            });
            pendingComments = [];
            continue;
        }
        flushDeclUnits();
        for (const c of pendingComments) {
            segments.push({ kind: 'block-comment', text: formatCommentNode(c, indent) });
        }
        pendingComments = [];
        if (node.type === 'rule') {
            segments.push({ kind: 'block', text: formatRuleNode(node, depth) });
        } else if (node.type === 'atrule') {
            segments.push({ kind: 'block', text: formatAtRuleNode(node, depth) });
        }
    }
    flushDeclUnits();
    for (const c of pendingComments) {
        segments.push({ kind: 'trailing-comment', text: formatCommentNode(c, indent) });
    }

    const lines = [];
    for (let i = 0; i < segments.length; i++) {
        const prev = i > 0 ? segments[i - 1] : null;
        const curr = segments[i];
        if (prev && (prev.kind === 'block' || curr.kind === 'block')) {
            lines.push('');
        }
        lines.push(curr.text);
    }
    return lines.join('\n');
}

function formatRuleNode(rule, depth) {
    const indent = INDENT_UNIT.repeat(depth);
    const parentIsKeyframes = rule.parent?.type === 'atrule' && /^(?:-\w+-)?keyframes$/i.test(rule.parent.name);
    const selectors = splitTopLevelSelectors(rule.selector);
    const selectorHeader = parentIsKeyframes
        ? `${indent}${selectors.join(', ')}`
        : selectors.map((sel) => `${indent}${sel}`).join(',\n');
    const children = rule.nodes ?? [];
    if (children.length === 0) {
        return `${selectorHeader} {}`;
    }
    const body = sortAndFormatRuleBody(children, depth + 1);
    return `${selectorHeader} {\n${body}\n${indent}}`;
}

function formatAtRuleNode(atRule, depth) {
    const indent = INDENT_UNIT.repeat(depth);
    const name = atRule.name.toLowerCase();
    const params = normalizeWhitespaceOutsideStrings(atRule.params ?? '');
    const header = params ? `@${name} ${params}` : `@${name}`;
    if (!atRule.nodes) {
        return `${indent}${header};`;
    }
    if (atRule.nodes.length === 0) {
        return `${indent}${header} {}`;
    }
    const body = formatContainerChildren(atRule.nodes, depth + 1);
    return `${indent}${header} {\n${body}\n${indent}}`;
}

function hasBlankLineBetween(prev, next) {
    const prevEnd = prev.source?.end?.line;
    const nextStart = next.source?.start?.line;
    if (typeof prevEnd === 'number' && typeof nextStart === 'number') {
        return nextStart - prevEnd > 1;
    }
    return false;
}

function formatContainerChildren(nodes, depth) {
    const chunks = [];
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const prev = i > 0 ? nodes[i - 1] : null;

        if (prev) {
            let needBlankLine = true;
            if (prev.type === 'comment') {
                needBlankLine = hasBlankLineBetween(prev, node);
            } else if (prev.type === 'decl' && node.type === 'decl') {
                needBlankLine = false;
            } else if (
                prev.type === 'atrule'
                && !prev.nodes
                && node.type === 'atrule'
                && !node.nodes
                && prev.name.toLowerCase() === node.name.toLowerCase()
            ) {
                needBlankLine = false;
            }
            if (needBlankLine) chunks.push('');
        }

        if (node.type === 'comment') {
            chunks.push(formatCommentNode(node, INDENT_UNIT.repeat(depth)));
        } else if (node.type === 'rule') {
            chunks.push(formatRuleNode(node, depth));
        } else if (node.type === 'atrule') {
            chunks.push(formatAtRuleNode(node, depth));
        } else if (node.type === 'decl') {
            chunks.push(formatDeclNode(node, INDENT_UNIT.repeat(depth)));
        }
    }
    return chunks.join('\n');
}

export function formatCssText(css, filename = 'style.css') {
    if (!css.trim()) return '';
    const root = postcss.parse(css, { from: filename });
    const formatted = formatContainerChildren(root.nodes ?? [], 0);
    return formatted ? `${formatted}\n` : '';
}

function stripGlobalWrappers(selector) {
    let out = '';
    let i = 0;
    while (i < selector.length) {
        if (selector.startsWith(':global(', i)) {
            let depth = 1;
            let j = i + ':global('.length;
            while (j < selector.length && depth > 0) {
                if (selector[j] === '(') depth++;
                else if (selector[j] === ')') depth--;
                j++;
            }
            i = j;
            continue;
        }
        out += selector[i++];
    }
    return out;
}

export function auditCssBlock(css, { file, scoped = false, baseLine = 1, checkFormat = true } = {}) {
    const issues = [];
    if (!css.trim()) return issues;

    let root;
    try {
        root = postcss.parse(css, { from: file });
    } catch (error) {
        issues.push({
            file,
            line: baseLine + ((error?.line ?? 1) - 1),
            kind: 'parse-error',
            detail: error instanceof Error ? error.message : String(error),
        });
        return issues;
    }

    if (GENERATED_ICON_CSS_RE.test(file)) {
        return issues;
    }

    const isRootWorkbenchShell = /(?:^|\/)components\/workbench\/styles\/shell\.css$/.test(file);

    // 1. Check transition: all
    root.walkDecls(/^transition(?:-property)?$/i, (decl) => {
        const value = decl.value;
        if (/(?:^|[\s,])all(?=$|[\s,])/.test(value)) {
            issues.push({
                file,
                line: baseLine + ((decl.source?.start?.line ?? 1) - 1),
                kind: 'transition-all',
                detail: `${decl.prop}: ${decl.value}`,
            });
        }
    });

    // 1b. Enforce !important file allowlist (only third-party inline-style / vendor-!important shims may use !important)
    if (!IMPORTANT_ALLOWLIST_RE.test(file)) {
        root.walkDecls((decl) => {
            if (decl.important) {
                issues.push({
                    file,
                    line: baseLine + ((decl.source?.start?.line ?? 1) - 1),
                    kind: 'disallowed-important',
                    detail: `${decl.prop}: ${decl.value} !important (use @layer cascade instead)`,
                });
            }
        });
    }

    // 2. Check scoped selector traps (:global(...) partial prefix + unscoped ancestor shell classes)
    if (scoped) {
        root.walkRules((rule) => {
            if (rule.parent?.type === 'atrule' && /^(?:-\w+-)?keyframes$/i.test(rule.parent.name)) return;
            const line = baseLine + ((rule.source?.start?.line ?? 1) - 1);
            for (const sel of splitTopLevelSelectors(rule.selector)) {
                const globalIdx = sel.indexOf(':global(');
                if (globalIdx !== -1) {
                    let depth = 1;
                    let i = globalIdx + ':global('.length;
                    while (i < sel.length && depth > 0) {
                        if (sel[i] === '(') depth++;
                        else if (sel[i] === ')') depth--;
                        i++;
                    }
                    const tail = sel.slice(i).trim();
                    if (tail !== '') {
                        issues.push({
                            file,
                            line,
                            kind: 'partial-global-selector',
                            detail: sel,
                        });
                    }
                }
                if (!isRootWorkbenchShell) {
                    const outsideGlobal = stripGlobalWrappers(sel);
                    if (/\.json-tool-(?:root|theme-scope)\b/.test(outsideGlobal)) {
                        issues.push({
                            file,
                            line,
                            kind: 'unscoped-ancestor-shell-selector',
                            detail: sel,
                        });
                    }
                }
            }
        });
    }

    // 3. Check duplicate selectors within the same container scope
    const checkContainerDuplicates = (container) => {
        if (container.type === 'atrule' && /^(?:-\w+-)?keyframes$/i.test(container.name)) return;
        const seenSelectors = new Map();
        for (const child of container.nodes ?? []) {
            if (child.type === 'rule') {
                const canonicalKey = splitTopLevelSelectors(child.selector).join(', ');
                const line = baseLine + ((child.source?.start?.line ?? 1) - 1);
                const firstLine = seenSelectors.get(canonicalKey);
                if (firstLine !== undefined) {
                    issues.push({
                        file,
                        line,
                        kind: 'duplicate-selector',
                        detail: `"${canonicalKey}" duplicates rule at line ${firstLine}`,
                    });
                } else {
                    seenSelectors.set(canonicalKey, line);
                }
            } else if (child.type === 'atrule' && child.nodes) {
                checkContainerDuplicates(child);
            }
        }
    };
    checkContainerDuplicates(root);

    // 4. Canonical formatting check
    if (checkFormat) {
        const expected = formatCssText(css, file);
        const normalizedActual = css.replace(/\r\n/g, '\n');
        const target = file.endsWith('.vue')
            ? (expected ? `\n${expected}` : '')
            : expected;
        if (normalizedActual !== target) {
            issues.push({
                file,
                line: baseLine,
                kind: 'unformatted-css',
                detail: 'CSS block differs from canonical format (run with --fix)',
            });
        }
    }

    return issues;
}

export function processFile(file, source, { fix = false, externalScopedCss = new Set() } = {}) {
    if (file.endsWith('.css')) {
        const scoped = externalScopedCss.has(file);
        if (GENERATED_ICON_CSS_RE.test(file)) {
            return { updated: source, issues: auditCssBlock(source, { file, scoped, checkFormat: false }) };
        }
        const next = fix ? formatCssText(source, file) : source;
        const issues = auditCssBlock(next, { file, scoped, baseLine: 1, checkFormat: !fix });
        return { updated: next, issues };
    }

    const { descriptor } = parseSfc(source, { filename: file });
    if (descriptor.styles.length === 0) {
        return { updated: source, issues: [] };
    }

    let updated = source;
    const patches = [];
    const issues = [];

    for (const block of descriptor.styles) {
        if (block.src) continue;
        const rawContent = source.slice(block.loc.start.offset, block.loc.end.offset);
        const baseLine = block.loc.start.line;
        const scoped = Boolean(block.scoped);

        if (fix) {
            const formatted = formatCssText(rawContent, file);
            const replacement = formatted ? `\n${formatted}` : '';
            if (replacement !== rawContent) {
                patches.push({
                    start: block.loc.start.offset,
                    end: block.loc.end.offset,
                    text: replacement,
                });
            }
            issues.push(...auditCssBlock(replacement, { file, scoped, baseLine, checkFormat: false }));
        } else {
            issues.push(...auditCssBlock(rawContent, { file, scoped, baseLine, checkFormat: true }));
        }
    }

    if (fix && patches.length > 0) {
        patches.sort((a, b) => b.start - a.start);
        for (const patch of patches) {
            updated = updated.slice(0, patch.start) + patch.text + updated.slice(patch.end);
        }
    }

    return { updated, issues };
}

function main() {
    const fix = process.argv.includes('--fix');
    const rootArgIdx = process.argv.indexOf('--root');
    const rootDir = rootArgIdx !== -1 && process.argv[rootArgIdx + 1]
        ? path.resolve(process.argv[rootArgIdx + 1])
        : ROOT;

    const files = walkStyleTargets(rootDir);
    const externalScopedCss = discoverExternalScopedCssFiles(files, rootDir);
    const allIssues = [];
    let fixedCount = 0;

    for (const file of files) {
        const abs = path.join(rootDir, file);
        const source = fs.readFileSync(abs, 'utf8');
        const { updated, issues } = processFile(file, source, { fix, externalScopedCss });
        if (fix && updated !== source) {
            fs.writeFileSync(abs, updated, 'utf8');
            fixedCount++;
        }
        allIssues.push(...issues);
    }

    if (allIssues.length > 0) {
        console.error(`[check-css] Found ${allIssues.length} violation(s):`);
        for (const issue of allIssues) {
            console.error(`  - ${issue.file}:${issue.line} (${issue.kind}) ${issue.detail}`);
        }
        process.exit(1);
    }

    const suffix = fix ? `, ${fixedCount} file(s) updated` : '';
    console.log(`[check-css] OK (${files.length} files checked${suffix}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main();
}
