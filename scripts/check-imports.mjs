import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { parse as parseSfc } from '@vue/compiler-sfc';
import ts from 'typescript';

const ROOT = process.cwd();
const SCAN_DIRS = ['src', 'scripts', 'tests'];
const SKIP_FILES = new Set([
    'src/App.vue',
    'src/main.ts',
]);
const TEXT_EXTENSIONS = /\.(ts|vue|mjs|js)$/;

const GROUP_LABELS = [
    'node built-in',
    'external package',
    'external side-effect',
    'alias',
    'parent relative',
    'sibling relative',
    'local side-effect',
];

function walkFiles(dir, out = []) {
    const absDir = path.join(ROOT, dir);
    if (!fs.existsSync(absDir)) return out;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
            walkFiles(rel, out);
        } else if (TEXT_EXTENSIONS.test(entry.name)) {
            out.push(rel.split(path.sep).join('/'));
        }
    }
    return out;
}

function compareCodePoint(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function classifySpecifier(spec, isSideEffect) {
    if (isSideEffect) {
        return spec.startsWith('.') || spec.startsWith('/') ? 6 : 2;
    }
    if (spec.startsWith('node:')) return 0;
    if (spec.startsWith('~/') || spec.startsWith('#') || spec.startsWith('@/')) return 3;
    if (spec.startsWith('../')) return 4;
    if (spec.startsWith('./')) return 5;
    return 1;
}

function formatNamedElement(el) {
    const typePrefix = el.isTypeOnly ? 'type ' : '';
    const prop = el.propertyName ? `${el.propertyName.text} as ` : '';
    return `${typePrefix}${prop}${el.name.text}`;
}

function buildImportLine(entry) {
    if (entry.isSideEffect) {
        return `import '${entry.specifier}';`;
    }
    const typeKeyword = entry.isTypeOnly ? 'type ' : '';
    if (entry.namespaceName) {
        return `import ${typeKeyword}* as ${entry.namespaceName} from '${entry.specifier}';`;
    }

    const parts = [];
    if (entry.defaultName) {
        parts.push(entry.defaultName);
    }
    if (entry.valueNamed.length > 0 || entry.typeNamed.length > 0) {
        const valueItems = [...entry.valueNamed].sort((a, b) => compareCodePoint(a.sortKey, b.sortKey));
        const typeItems = [...entry.typeNamed].sort((a, b) => compareCodePoint(a.sortKey, b.sortKey));
        const allNamed = entry.isTypeOnly
            ? [...typeItems, ...valueItems].map((item) => item.renderedNoType)
            : [
                ...valueItems.map((item) => item.renderedNoType),
                ...typeItems.map((item) => `type ${item.renderedNoType}`),
            ];
        parts.push(`{ ${allNamed.join(', ')} }`);
    }

    if (parts.length === 0) {
        return `import '${entry.specifier}';`;
    }
    return `import ${typeKeyword}${parts.join(', ')} from '${entry.specifier}';`;
}

function parseImportEntry(imp, scriptContent, isFirstStatement, headerEndOffset) {
    const specifier = ts.isStringLiteral(imp.moduleSpecifier) ? imp.moduleSpecifier.text : '';
    const clause = imp.importClause;
    const stmtStart = imp.getStart();
    const stmtEnd = imp.getEnd();

    let leadingComments = '';
    let removeStart = stmtStart;
    if (!isFirstStatement) {
        const leadRanges = ts.getLeadingCommentRanges(scriptContent, imp.getFullStart()) || [];
        const attached = leadRanges.filter((r) => r.pos >= headerEndOffset);
        if (attached.length > 0) {
            removeStart = attached[0].pos;
            leadingComments = attached
                .map((r) => scriptContent.slice(r.pos, r.end).trim())
                .join('\n');
        }
    }

    let removeEnd = stmtEnd;
    if (scriptContent[removeEnd] === '\r') removeEnd++;
    if (scriptContent[removeEnd] === '\n') removeEnd++;

    if (!clause) {
        return {
            specifier,
            group: classifySpecifier(specifier, true),
            isSideEffect: true,
            isTypeOnly: false,
            namespaceName: null,
            defaultName: null,
            valueNamed: [],
            typeNamed: [],
            comments: leadingComments ? [leadingComments] : [],
            removeStart,
            removeEnd,
            originalIndex: 0,
        };
    }

    const isStatementTypeOnly = Boolean(clause.isTypeOnly);
    const defaultName = clause.name ? clause.name.text : null;
    const namedBindings = clause.namedBindings;
    let namespaceName = null;
    const valueNamed = [];
    const typeNamed = [];

    if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        namespaceName = namedBindings.name.text;
    } else if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const el of namedBindings.elements) {
            const prop = el.propertyName ? `${el.propertyName.text} as ` : '';
            const renderedNoType = `${prop}${el.name.text}`;
            const item = {
                key: formatNamedElement({ ...el, isTypeOnly: isStatementTypeOnly || el.isTypeOnly }),
                sortKey: `${prop}${el.name.text}`.toLowerCase() + '\0' + `${prop}${el.name.text}`,
                renderedNoType,
            };
            if (isStatementTypeOnly || el.isTypeOnly) {
                typeNamed.push(item);
            } else {
                valueNamed.push(item);
            }
        }
    }

    const effectiveTypeOnly = isStatementTypeOnly || (!defaultName && !namespaceName && valueNamed.length === 0 && typeNamed.length > 0);
    return {
        specifier,
        group: classifySpecifier(specifier, false),
        isSideEffect: false,
        isTypeOnly: effectiveTypeOnly,
        namespaceName,
        defaultName,
        valueNamed,
        typeNamed,
        comments: leadingComments ? [leadingComments] : [],
        removeStart,
        removeEnd,
        originalIndex: 0,
    };
}

function canMergeEntries(a, b) {
    if (a.specifier !== b.specifier) return false;
    if (a.isSideEffect || b.isSideEffect) return false;
    if (a.namespaceName || b.namespaceName) return false;
    const hasDefault = Boolean(a.defaultName || b.defaultName);
    const allType = a.isTypeOnly && b.isTypeOnly;
    const hasNamed = (a.valueNamed.length + a.typeNamed.length + b.valueNamed.length + b.typeNamed.length) > 0;
    if (allType && hasDefault && hasNamed) return false;
    if (a.defaultName && b.defaultName && a.defaultName !== b.defaultName) return false;
    if (Boolean(a.defaultName && a.isTypeOnly) !== Boolean(b.defaultName && b.isTypeOnly)) return false;
    return true;
}

function mergeImportEntries(entries) {
    const merged = [];
    for (const entry of entries) {
        const target = merged.find((item) => canMergeEntries(item, entry));
        if (!target) {
            merged.push({
                ...entry,
                valueNamed: [...entry.valueNamed],
                typeNamed: [...entry.typeNamed],
                comments: [...entry.comments],
            });
            continue;
        }
        if (!target.defaultName && entry.defaultName) {
            target.defaultName = entry.defaultName;
        }
        const seenValue = new Set(target.valueNamed.map((x) => x.renderedNoType));
        for (const item of entry.valueNamed) {
            if (!seenValue.has(item.renderedNoType)) {
                seenValue.add(item.renderedNoType);
                target.valueNamed.push(item);
            }
        }
        const seenType = new Set(target.typeNamed.map((x) => x.renderedNoType));
        for (const item of entry.typeNamed) {
            if (!seenType.has(item.renderedNoType)) {
                seenType.add(item.renderedNoType);
                target.typeNamed.push(item);
            }
        }
        target.isTypeOnly = target.isTypeOnly && entry.isTypeOnly && !target.defaultName;
        for (const comment of entry.comments) {
            if (!target.comments.includes(comment)) target.comments.push(comment);
        }
    }
    return merged;
}

function normalizeScriptBlock(file, scriptContent, scriptKind) {
    const sf = ts.createSourceFile(file, scriptContent, ts.ScriptTarget.Latest, true, scriptKind);
    const importStmts = [];
    let lastImportStmtIdx = -1;
    for (let i = 0; i < sf.statements.length; i++) {
        if (ts.isImportDeclaration(sf.statements[i])) {
            importStmts.push({ stmt: sf.statements[i], idx: i });
            lastImportStmtIdx = i;
        }
    }
    if (importStmts.length === 0) {
        return { violations: [], updatedContent: scriptContent };
    }

    const firstStmt = sf.statements[0];
    const headerEndOffset = firstStmt.getStart(sf);
    const rawHeader = scriptContent.slice(0, headerEndOffset);

    const parsedEntries = importStmts.map(({ stmt, idx }, orderIdx) => {
        const entry = parseImportEntry(stmt, scriptContent, idx === 0, headerEndOffset);
        entry.originalIndex = orderIdx;
        return entry;
    });

    const mergedEntries = mergeImportEntries(parsedEntries);

    const grouped = new Map();
    for (let g = 0; g <= 6; g++) grouped.set(g, []);
    for (const entry of mergedEntries) {
        grouped.get(entry.group).push(entry);
    }

    for (const g of [0, 1, 3, 4, 5]) {
        grouped.get(g).sort((a, b) => {
            const specCmp = compareCodePoint(a.specifier, b.specifier);
            if (specCmp !== 0) return specCmp;
            if (a.isTypeOnly !== b.isTypeOnly) return a.isTypeOnly ? 1 : -1;
            return a.originalIndex - b.originalIndex;
        });
    }

    const renderedGroups = [];
    for (let g = 0; g <= 6; g++) {
        const items = grouped.get(g);
        if (!items || items.length === 0) continue;
        const lines = [];
        for (const item of items) {
            if (item.comments.length > 0) {
                lines.push(item.comments.join('\n'));
            }
            lines.push(buildImportLine(item));
        }
        renderedGroups.push(lines.join('\n'));
    }

    const canonicalImportsText = renderedGroups.join('\n\n');

    let rest = '';
    let cursor = headerEndOffset;
    const sortedRemovals = [...parsedEntries].sort((a, b) => a.removeStart - b.removeStart);
    let lastInterleavedLen = 0;
    for (const r of sortedRemovals) {
        const start = Math.max(cursor, r.removeStart);
        rest += scriptContent.slice(cursor, start);
        cursor = Math.max(cursor, r.removeEnd);
        lastInterleavedLen = rest.length;
    }
    rest += scriptContent.slice(cursor);
    if (lastInterleavedLen > 0) {
        const prefix = rest.slice(0, lastInterleavedLen + 4).replace(/(?:\r?\n){3,}/g, '\n\n');
        rest = prefix + rest.slice(lastInterleavedLen + 4);
    }
    rest = rest.replace(/^(?:[ \t]*\r?\n)+/, '');

    const hasLeadingBreak = rawHeader.length > 0;
    const hasTrailingNewline = scriptContent.endsWith('\n') || scriptContent.length === 0;
    let rebuilt = rawHeader + canonicalImportsText;
    if (rest.length > 0) {
        rebuilt += '\n\n' + rest;
    } else if (hasTrailingNewline && !rebuilt.endsWith('\n')) {
        rebuilt += '\n';
    }
    if (!hasLeadingBreak && rebuilt.startsWith('\n')) {
        rebuilt = rebuilt.replace(/^\r?\n/, '');
    }

    const violations = [];
    const multilineCount = importStmts.filter(({ stmt }) => stmt.getText(sf).includes('\n')).length;
    if (multilineCount > 0) {
        violations.push(`${multilineCount} multi-line import(s)`);
    }
    if (lastImportStmtIdx > importStmts.length - 1) {
        violations.push('non-import statement(s) interleaved with imports');
    }
    if (mergedEntries.length < parsedEntries.length) {
        violations.push(`${parsedEntries.length - mergedEntries.length} duplicate module specifier(s)`);
    }

    if (rebuilt !== scriptContent && violations.length === 0) {
        let prevGroup = -1;
        let orderBad = false;
        for (const entry of parsedEntries) {
            if (entry.group < prevGroup) {
                orderBad = true;
                break;
            }
            prevGroup = entry.group;
        }
        if (orderBad) {
            violations.push(`import group ordering (${GROUP_LABELS[prevGroup]} -> ${GROUP_LABELS[parsedEntries.find((e, idx) => idx > 0 && e.group < parsedEntries[idx - 1].group)?.group ?? 0]})`);
        } else {
            violations.push('import sorting, blank-line group spacing, or specifier formatting');
        }
    }

    return { violations, updatedContent: rebuilt };
}

function collectVueTemplateRefs(templateContent) {
    const refs = new Set();
    if (!templateContent) return refs;
    const refRe = /\bref\s*=\s*(?:"([A-Za-z_$][A-Za-z0-9_$]*)"|'([A-Za-z_$][A-Za-z0-9_$]*)')/g;
    let match;
    while ((match = refRe.exec(templateContent)) !== null) {
        refs.add(match[1] || match[2]);
    }
    return refs;
}

function runCommandCapture(bin, args) {
    const res = spawnSync(bin, args, {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    });
    return {
        status: res.status ?? 1,
        output: `${res.stdout || ''}\n${res.stderr || ''}`,
    };
}

function auditUnusedSymbols() {
    const issues = [];
    const vueTscBin = path.join(ROOT, 'node_modules/.bin/vue-tsc');
    const tscBin = path.join(ROOT, 'node_modules/.bin/tsc');

    const appRes = runCommandCapture(vueTscBin, ['--noEmit', '--noUnusedLocals', '--noUnusedParameters', '--pretty', 'false']);
    if (appRes.status !== 0) {
        const templateRefsCache = new Map();
        const diagRe = /^([^\s(][^(]*?\.(?:ts|vue))\((\d+),(\d+)\): error (TS\d+): (?:'([^']+)'.*|(.+))$/;
        const colonDiagRe = /^([^\s:][^:]*?\.(?:ts|vue)):(\d+):(\d+) - error (TS\d+): (?:'([^']+)'.*|(.+))$/;
        for (const rawLine of appRes.output.split(/\r?\n/)) {
            const line = rawLine.trim();
            const m = diagRe.exec(line) || colonDiagRe.exec(line);
            if (!m) continue;
            const [, file, lineNo, colNo, code, ident] = m;
            if ((code === 'TS6133' || code === 'TS6192') && ident && file.endsWith('.vue')) {
                if (!templateRefsCache.has(file)) {
                    const abs = path.join(ROOT, file);
                    const sfc = fs.existsSync(abs) ? parseSfc(fs.readFileSync(abs, 'utf8'), { filename: file }) : null;
                    templateRefsCache.set(file, collectVueTemplateRefs(sfc?.descriptor?.template?.content || ''));
                }
                if (templateRefsCache.get(file).has(ident)) {
                    continue;
                }
            }
            if (code === 'TS6133' || code === 'TS6192' || code === 'TS6196' || code === 'TS6198' || code === 'TS6199') {
                issues.push(`[app] ${file}:${lineNo}:${colNo} ${code} ${ident || m[6] || ''}`);
            } else {
                issues.push(`[app] ${line}`);
            }
        }
    }

    const scriptFiles = walkFiles('scripts').filter((f) => f.endsWith('.mjs'));
    if (scriptFiles.length > 0) {
        const scriptsRes = runCommandCapture(tscBin, [
            '--allowJs', '--checkJs', '--noEmit', '--noUnusedLocals', '--noUnusedParameters',
            '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'Bundler',
            ...scriptFiles,
        ]);
        for (const line of scriptsRes.output.split(/\r?\n/)) {
            if (/\b(?:TS6133|TS6192)\b/.test(line)) {
                issues.push(`[scripts] ${line.trim()}`);
            }
        }
    }

    for (const file of walkFiles('tests')) {
        const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
        const kind = file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
        const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, kind);
        const importedNames = [];
        for (const st of sf.statements) {
            if (!ts.isImportDeclaration(st) || !st.importClause) continue;
            if (st.importClause.name) importedNames.push(st.importClause.name.text);
            const nb = st.importClause.namedBindings;
            if (nb && ts.isNamespaceImport(nb)) importedNames.push(nb.name.text);
            if (nb && ts.isNamedImports(nb)) {
                for (const el of nb.elements) importedNames.push(el.name.text);
            }
        }
        if (importedNames.length === 0) continue;
        const counts = new Map(importedNames.map((n) => [n, 0]));
        const visit = (node) => {
            if (ts.isIdentifier(node) && counts.has(node.text)) {
                counts.set(node.text, counts.get(node.text) + 1);
            }
            ts.forEachChild(node, visit);
        };
        visit(sf);
        for (const [name, count] of counts) {
            if (count <= 1) {
                issues.push(`[tests] ${file}: unused import '${name}'`);
            }
        }
    }

    return issues;
}

function main() {
    const args = new Set(process.argv.slice(2));
    const fix = args.has('--fix');
    const importsOnly = args.has('--imports-only');

    const files = SCAN_DIRS.flatMap((dir) => walkFiles(dir)).sort();
    const importIssues = [];
    let fixedCount = 0;

    for (const file of files) {
        if (SKIP_FILES.has(file)) continue;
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
                const blockSlice = nextRaw.slice(startOffset, endOffset);
                const leadingNewline = blockSlice.startsWith('\r\n') ? '\r\n' : blockSlice.startsWith('\n') ? '\n' : '';
                const inner = leadingNewline ? blockSlice.slice(leadingNewline.length) : blockSlice;

                const { violations, updatedContent } = normalizeScriptBlock(file, inner, ts.ScriptKind.TS);
                if (updatedContent !== inner) {
                    const detail = violations.length > 0 ? violations.join('; ') : 'import normalization needed';
                    if (fix) {
                        nextRaw = nextRaw.slice(0, startOffset) + leadingNewline + updatedContent + nextRaw.slice(endOffset);
                        fileChanged = true;
                    } else {
                        importIssues.push(`${file}: ${detail}`);
                    }
                }
            }

            if (fix && fileChanged) {
                fs.writeFileSync(absPath, nextRaw, 'utf8');
                fixedCount++;
            }
        } else {
            const scriptKind = file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
            const { violations, updatedContent } = normalizeScriptBlock(file, raw, scriptKind);
            if (updatedContent !== raw) {
                const detail = violations.length > 0 ? violations.join('; ') : 'import normalization needed';
                if (fix) {
                    fs.writeFileSync(absPath, updatedContent, 'utf8');
                    fixedCount++;
                } else {
                    importIssues.push(`${file}: ${detail}`);
                }
            }
        }
    }

    if (fix) {
        console.log(`[check-imports] Normalized import blocks in ${fixedCount} file(s).`);
    }

    if (importIssues.length > 0) {
        console.error(`[check-imports] Found ${importIssues.length} import style violation(s):`);
        for (const issue of importIssues) {
            console.error(`  - ${issue}`);
        }
        process.exitCode = 1;
        return;
    }

    if (!importsOnly) {
        const unusedIssues = auditUnusedSymbols();
        if (unusedIssues.length > 0) {
            console.error(`[check-imports] Found ${unusedIssues.length} unused symbol issue(s):`);
            for (const issue of unusedIssues) {
                console.error(`  - ${issue}`);
            }
            process.exitCode = 1;
            return;
        }
    }

    console.log(`[check-imports] OK (${files.length - SKIP_FILES.size} files checked${importsOnly ? ', imports-only' : ', imports + unused symbols'}).`);
}

main();
