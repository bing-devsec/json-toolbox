import fs from 'node:fs';
import path from 'node:path';

import { parse as parseSfc } from '@vue/compiler-sfc';
import ts from 'typescript';

const ROOT = process.cwd();
const SCAN_DIRS = ['src'];
const SKIP_FILES = new Set([
    'src/App.vue',
    'src/main.ts',
]);
const SOURCE_EXTENSIONS = /\.(ts|mts|js|mjs|vue)$/;

function walkFiles(dir, out = []) {
    const absDir = path.join(ROOT, dir);
    if (!fs.existsSync(absDir)) return out;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'release') continue;
            walkFiles(rel, out);
        } else if (SOURCE_EXTENSIONS.test(entry.name)) {
            out.push(rel.split(path.sep).join('/'));
        }
    }
    return out;
}

function hasMultilineTypeLiteral(node, sf) {
    let found = false;
    const visit = (child) => {
        if (found) return;
        if (ts.isTypeLiteralNode(child) && child.getText(sf).includes('\n')) {
            found = true;
            return;
        }
        ts.forEachChild(child, visit);
    };
    ts.forEachChild(node, visit);
    return found;
}

function hasCommentsInSpan(text) {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
    for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
        if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) return true;
    }
    return false;
}

function collapseSignatureHeader(headerText, trailingSpace) {
    const collapsed = headerText
        .replace(/\s*\r?\n\s*/g, ' ')
        .replace(/\(\s+/g, '(')
        .replace(/,\s*\)/g, ')')
        .replace(/\s+\)/g, ')')
        .replace(/<\s+/g, '<')
        .replace(/,\s*>/g, '>')
        .replace(/\s+>/g, '>')
        .trimEnd();
    return collapsed + trailingSpace;
}

function collectSignatureIssues(file, code) {
    const sf = ts.createSourceFile(`${file}.ts`, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const items = [];
    const visit = (node) => {
        let start = -1;
        let end = -1;
        let trailingSpace = '';
        let kind = '';
        if (
            (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) || ts.isFunctionExpression(node))
            && node.body
        ) {
            start = node.getStart(sf);
            end = node.body.getStart(sf);
            trailingSpace = ' ';
            kind = ts.SyntaxKind[node.kind];
        } else if (ts.isArrowFunction(node) && node.body) {
            start = node.getStart(sf);
            end = node.equalsGreaterThanToken.getEnd();
            kind = 'ArrowFunction';
        } else if (ts.isFunctionTypeNode(node) || ts.isMethodSignature(node) || ts.isCallSignatureDeclaration(node)) {
            start = node.getStart(sf);
            end = node.getEnd();
            kind = ts.SyntaxKind[node.kind];
        }

        if (start >= 0 && end > start) {
            const headerText = code.slice(start, end);
            if (headerText.includes('\n')) {
                const loc = sf.getLineAndCharacterOfPosition(start);
                const autoFixable = !hasCommentsInSpan(headerText) && !hasMultilineTypeLiteral(node, sf);
                items.push({
                    start,
                    end,
                    trailingSpace,
                    kind,
                    line: loc.line + 1,
                    col: loc.character + 1,
                    autoFixable,
                    preview: headerText.replace(/\s+/g, ' ').trim().slice(0, 120),
                });
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return items;
}

function normalizeScriptBlock(file, blockCode, fix) {
    let nextCode = blockCode;
    let fixedCount = 0;
    if (fix) {
        for (let pass = 0; pass < 3; pass++) {
            const fixable = collectSignatureIssues(file, nextCode)
                .filter((item) => item.autoFixable)
                .sort((a, b) => a.start - b.start || b.end - a.end);
            const outermost = [];
            for (const item of fixable) {
                const prev = outermost[outermost.length - 1];
                if (!prev || item.start >= prev.end) outermost.push(item);
            }
            if (outermost.length === 0) break;
            for (let i = outermost.length - 1; i >= 0; i--) {
                const item = outermost[i];
                const replaced = collapseSignatureHeader(nextCode.slice(item.start, item.end), item.trailingSpace);
                nextCode = nextCode.slice(0, item.start) + replaced + nextCode.slice(item.end);
                fixedCount++;
            }
        }
    }
    const remaining = collectSignatureIssues(file, nextCode);
    return { code: nextCode, fixedCount, remaining };
}

function main() {
    const fix = process.argv.slice(2).includes('--fix');
    const files = SCAN_DIRS.flatMap((dir) => walkFiles(dir)).sort();
    const violations = [];
    let checkedFiles = 0;
    let totalFixed = 0;

    for (const file of files) {
        if (SKIP_FILES.has(file)) continue;
        checkedFiles++;
        const absPath = path.join(ROOT, file);
        const raw = fs.readFileSync(absPath, 'utf8');

        if (file.endsWith('.vue')) {
            const { descriptor } = parseSfc(raw, { filename: file });
            const blocks = [descriptor.scriptSetup, descriptor.script]
                .filter(Boolean)
                .sort((a, b) => b.loc.start.offset - a.loc.start.offset);
            let nextRaw = raw;
            let fileChanged = false;
            for (const block of blocks) {
                const startOffset = block.loc.start.offset;
                const endOffset = block.loc.end.offset;
                const result = normalizeScriptBlock(file, nextRaw.slice(startOffset, endOffset), fix);
                if (result.fixedCount > 0) {
                    nextRaw = nextRaw.slice(0, startOffset) + result.code + nextRaw.slice(endOffset);
                    fileChanged = true;
                    totalFixed += result.fixedCount;
                }
                for (const item of result.remaining) {
                    const prefixLines = nextRaw.slice(0, startOffset).split('\n').length - 1;
                    violations.push({ file, line: prefixLines + item.line, col: item.col, kind: item.kind, preview: item.preview });
                }
            }
            if (fix && fileChanged) fs.writeFileSync(absPath, nextRaw, 'utf8');
        } else {
            const result = normalizeScriptBlock(file, raw, fix);
            if (fix && result.fixedCount > 0) {
                fs.writeFileSync(absPath, result.code, 'utf8');
                totalFixed += result.fixedCount;
            }
            for (const item of result.remaining) {
                violations.push({ file, line: item.line, col: item.col, kind: item.kind, preview: item.preview });
            }
        }
    }

    if (fix && totalFixed > 0) {
        console.log(`[check-signatures] Fixed ${totalFixed} multiline signature(s) across ${checkedFiles} files.`);
    }

    if (violations.length > 0) {
        console.error(`[check-signatures] Found ${violations.length} multiline signature(s):`);
        for (const v of violations) {
            console.error(`  - ${v.file}:${v.line}:${v.col} (${v.kind}): ${v.preview}`);
        }
        process.exit(1);
    }

    console.log(`[check-signatures] OK (${checkedFiles} files checked, all signatures single-line).`);
}

main();
