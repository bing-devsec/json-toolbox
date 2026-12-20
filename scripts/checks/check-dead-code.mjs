import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse as parseSfc } from '@vue/compiler-sfc';
import postcss from 'postcss';
import ts from 'typescript';

const ROOT = process.cwd();
const PROD_SCAN_DIRS = ['src', 'public'];
const PROD_ROOT_FILES = ['vite.config.ts'];
const NON_PROD_SCAN_DIRS = ['scripts', 'tests'];
const SKIP_DIRS = new Set(['node_modules', '.git', '.nuxt', '.output', 'dist', 'release', '.cache', 'coverage', 'store', 'store-assets']);
const CODE_EXT_RE = /\.(ts|mts|js|mjs|vue|css)$/;
const IDENT_RE = /[A-Za-z_$][A-Za-z0-9_$]*/g;
const THIRD_PARTY_VAR_PREFIX_RE = /^--(?:el|os|vscode|json-codicon)-/;

function toPosix(p) {
    return p.split(path.sep).join('/');
}

function walkDir(relDir, out = []) {
    const absDir = path.join(ROOT, relDir);
    if (!fs.existsSync(absDir)) return out;
    for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
        const rel = toPosix(path.join(relDir, ent.name));
        if (ent.isDirectory()) walkDir(rel, out);
        else if (CODE_EXT_RE.test(ent.name)) out.push(rel);
    }
    return out;
}

function collectFiles() {
    const prodFiles = [];
    for (const rf of PROD_ROOT_FILES) {
        if (fs.existsSync(path.join(ROOT, rf))) prodFiles.push(rf);
    }
    for (const dir of PROD_SCAN_DIRS) walkDir(dir, prodFiles);
    const nonProdFiles = [];
    for (const dir of NON_PROD_SCAN_DIRS) walkDir(dir, nonProdFiles);
    return {
        prodFiles: [...new Set(prodFiles)].sort(),
        nonProdFiles: [...new Set(nonProdFiles)].sort(),
    };
}

function resolveImportSpecifier(fromRel, rawSpec) {
    const spec = rawSpec.split('?')[0];
    if (!spec) return null;
    let candidateBase = null;
    if (spec.startsWith('@/')) {
        candidateBase = path.join(ROOT, 'src', spec.slice(2));
    } else if (spec.startsWith('~/')) {
        candidateBase = path.join(ROOT, 'src', spec.slice(2));
    } else if (spec.startsWith('.')) {
        candidateBase = path.resolve(ROOT, path.dirname(fromRel), spec);
    } else {
        return null;
    }

    const candidates = [
        candidateBase,
        `${candidateBase}.ts`,
        `${candidateBase}.mts`,
        `${candidateBase}.js`,
        `${candidateBase}.mjs`,
        `${candidateBase}.vue`,
        `${candidateBase}.css`,
        `${candidateBase}.d.ts`,
        path.join(candidateBase, 'index.ts'),
        path.join(candidateBase, 'index.js'),
        path.join(candidateBase, 'index.mjs'),
    ];
    for (const abs of candidates) {
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            const rel = toPosix(path.relative(ROOT, abs));
            if (!rel.startsWith('..')) return rel;
        }
    }
    return null;
}

function extractScriptSpecifiers(code, fileName, { runtimeOnly = false } = {}) {
    const specs = [];
    const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = (node) => {
        if (ts.isImportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
            if (runtimeOnly) {
                const clause = node.importClause;
                if (clause?.isTypeOnly) return;
                if (clause && !clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
                    const hasValue = clause.namedBindings.elements.some((el) => !el.isTypeOnly);
                    if (!hasValue) return;
                }
            }
            specs.push(node.moduleSpecifier.text);
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
            if (runtimeOnly) {
                if (node.isTypeOnly) return;
                if (node.exportClause && ts.isNamedExports(node.exportClause)) {
                    const hasValue = node.exportClause.elements.some((el) => !el.isTypeOnly);
                    if (!hasValue) return;
                }
            }
            specs.push(node.moduleSpecifier.text);
        } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            const arg = node.arguments[0];
            if (arg && ts.isStringLiteral(arg)) {
                specs.push(arg.text);
            } else if (arg && ts.isTemplateExpression(arg) && arg.head.text.startsWith('./')) {
                specs.push(`__TEMPLATE__:${arg.head.text}:${arg.templateSpans.map((s) => s.literal.text).join(':')}`);
            }
        } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL' && node.arguments?.[0] && ts.isStringLiteral(node.arguments[0])) {
            specs.push(node.arguments[0].text);
        }
        ts.forEachChild(node, visit);
    };
    visit(sf);
    return specs;
}

function extractFileDependencies(rel, content, prodSet, { runtimeOnly = false } = {}) {
    const deps = new Set();
    const addSpec = (rawSpec) => {
        if (rawSpec.startsWith('__TEMPLATE__:')) {
            const [, head, tail] = rawSpec.split(':');
            const baseDir = toPosix(path.normalize(path.join(path.dirname(rel), head)));
            for (const candidate of prodSet) {
                if (candidate.startsWith(baseDir) && (!tail || candidate.includes(tail))) {
                    deps.add(candidate);
                }
            }
            return;
        }
        const resolved = resolveImportSpecifier(rel, rawSpec);
        if (resolved) deps.add(resolved);
    };

    if (rel.endsWith('.vue')) {
        const { descriptor } = parseSfc(content, { filename: rel });
        for (const block of [descriptor.script, descriptor.scriptSetup]) {
            if (!block) continue;
            if (block.src) addSpec(block.src);
            for (const spec of extractScriptSpecifiers(block.content, `${rel}.ts`, { runtimeOnly })) addSpec(spec);
        }
        for (const style of descriptor.styles) {
            if (style.src) addSpec(style.src);
            for (const m of style.content.matchAll(/@import\s+['"]([^'"]+)['"]/g)) addSpec(m[1]);
        }
    } else if (rel.endsWith('.css')) {
        for (const m of content.matchAll(/@import\s+['"]([^'"]+)['"]/g)) addSpec(m[1]);
    } else {
        for (const spec of extractScriptSpecifiers(content, rel, { runtimeOnly })) addSpec(spec);
        if (!runtimeOnly && (rel === 'vite.config.ts' || rel.startsWith('scripts/vite/'))) {
            for (const m of content.matchAll(/['"]\/?(src\/[^'"]+\.(?:css|ts|vue))['"]/g)) {
                if (prodSet.has(m[1])) deps.add(m[1]);
            }
        }
    }
    return [...deps];
}

function isProductionEntry(rel) {
    if (PROD_ROOT_FILES.includes(rel)) return true;
    if (rel === 'src/main.ts') return true;
    if (rel.startsWith('public/')) return true;
    if (rel.endsWith('.d.ts')) return true;
    if (/^src\/workers\/[^/]+\.worker\.ts$/.test(rel)) return true;
    return false;
}

export function runDeadCodeCheck() {
    const { prodFiles, nonProdFiles } = collectFiles();
    const prodSet = new Set(prodFiles);
    const contents = new Map();
    for (const rel of [...prodFiles, ...nonProdFiles]) {
        contents.set(rel, fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    }

    // 1. Production reachability graph (tests/** strictly excluded from entrypoints!)
    const viteScripts = nonProdFiles.filter((f) => f.startsWith('scripts/vite/'));
    const queue = [...prodFiles.filter(isProductionEntry), ...viteScripts];
    const reachable = new Set(queue);
    while (queue.length > 0) {
        const cur = queue.pop();
        const text = contents.get(cur) ?? '';
        for (const dep of extractFileDependencies(cur, text, prodSet)) {
            if (!reachable.has(dep)) {
                reachable.add(dep);
                queue.push(dep);
            }
        }
    }

    const unreachableFiles = prodFiles.filter((f) => !reachable.has(f));

    // 2. Unused exports & production-dead test-only exports
    const prodIdentFiles = new Map();
    const allIdentFiles = new Map();
    const recordTokens = (map, rel, text) => {
        for (const m of text.matchAll(IDENT_RE)) {
            let set = map.get(m[0]);
            if (!set) {
                set = new Set();
                map.set(m[0], set);
            }
            set.add(rel);
        }
    };
    for (const rel of prodFiles) {
        const text = contents.get(rel) ?? '';
        recordTokens(prodIdentFiles, rel, text);
        recordTokens(allIdentFiles, rel, text);
    }
    for (const rel of nonProdFiles) {
        recordTokens(allIdentFiles, rel, contents.get(rel) ?? '');
    }

    const unusedExports = [];
    const testOnlyDeadExports = [];
    const EXPORT_AUDIT_PREFIXES = [
        'src/components/',
        'src/composables/',
        'src/extension/',
        'src/themes/',
        'src/utils/',
        'src/workers/',
    ];

    for (const rel of prodFiles) {
        if (!rel.endsWith('.ts') || rel.endsWith('.d.ts')) continue;
        if (!EXPORT_AUDIT_PREFIXES.some((p) => rel.startsWith(p))) continue;
        const code = contents.get(rel) ?? '';
        const sf = ts.createSourceFile(rel, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

        const countInSf = (ident) => {
            let count = 0;
            const visit = (n) => {
                if (ts.isIdentifier(n) && n.text === ident) count++;
                ts.forEachChild(n, visit);
            };
            visit(sf);
            return count;
        };

        for (const stmt of sf.statements) {
            if (!ts.canHaveModifiers(stmt)) continue;
            const mods = ts.getModifiers(stmt);
            const exportMod = mods?.find((m) => m.kind === ts.SyntaxKind.ExportKeyword);
            const defaultMod = mods?.find((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
            if (!exportMod || defaultMod) continue;

            const names = [];
            if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) || ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) {
                if (stmt.name) names.push(stmt.name.text);
            } else if (ts.isVariableStatement(stmt)) {
                for (const decl of stmt.declarationList.declarations) {
                    if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
                }
            }

            const line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
            for (const name of names) {
                const allRefs = allIdentFiles.get(name) ?? new Set();
                const externalAny = [...allRefs].some((f) => f !== rel);
                if (!externalAny) {
                    unusedExports.push({ file: rel, line, name });
                    continue;
                }
                const prodRefs = prodIdentFiles.get(name) ?? new Set();
                const externalProd = [...prodRefs].some((f) => f !== rel);
                if (!externalProd && countInSf(name) <= 1) {
                    testOnlyDeadExports.push({ file: rel, line, name });
                }
            }
        }
    }

    // 3. Dead CSS custom properties across production CSS / Vue / theme token maps
    const definedVars = new Map();
    const usedVars = new Set();
    const usedVarPrefixes = [];

    const recordDefinedVar = (prop, rel) => {
        if (!prop.startsWith('--') || THIRD_PARTY_VAR_PREFIX_RE.test(prop)) return;
        if (!definedVars.has(prop)) definedVars.set(prop, rel);
    };

    const scanCssBlock = (cssText, rel) => {
        const root = postcss.parse(cssText, { from: rel });
        root.walkDecls((decl) => {
            if (decl.prop.startsWith('--')) recordDefinedVar(decl.prop, rel);
            for (const m of decl.value.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) {
                usedVars.add(m[1]);
            }
        });
    };

    for (const rel of prodFiles) {
        const text = contents.get(rel) ?? '';
        if (rel.endsWith('.css')) {
            scanCssBlock(text, rel);
        } else if (rel.endsWith('.vue')) {
            const { descriptor } = parseSfc(text, { filename: rel });
            for (const style of descriptor.styles) scanCssBlock(style.content, rel);
            for (const m of text.matchAll(/['"](--[A-Za-z0-9_-]+)['"]\s*:/g)) recordDefinedVar(m[1], rel);
            for (const m of text.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) usedVars.add(m[1]);
        } else if (rel.endsWith('.ts')) {
            for (const m of text.matchAll(/['"](--[A-Za-z0-9_-]+)['"]\s*:/g)) recordDefinedVar(m[1], rel);
            for (const m of text.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) usedVars.add(m[1]);
            for (const m of text.matchAll(/var\(\s*\$\{[^}]+\}|`(--[A-Za-z0-9_-]+-)\$\{/g)) {
                if (m[1]) usedVarPrefixes.push(m[1]);
            }
            for (const m of text.matchAll(/getPropertyValue\(\s*['"](--[A-Za-z0-9_-]+)['"]/g)) usedVars.add(m[1]);
        }
    }

    const deadCssVars = [];
    for (const [prop, rel] of definedVars.entries()) {
        if (usedVars.has(prop)) continue;
        if (usedVarPrefixes.some((prefix) => prop.startsWith(prefix))) continue;
        deadCssVars.push({ file: rel, prop });
    }

    // 4. Runtime circular dependencies & layer boundaries
    const runtimeGraph = new Map();
    const layerViolations = [];
    for (const rel of prodFiles) {
        const text = contents.get(rel) ?? '';
        const runtimeDeps = extractFileDependencies(rel, text, prodSet, { runtimeOnly: true }).filter((d) => prodSet.has(d) && d !== rel);
        runtimeGraph.set(rel, runtimeDeps);

        if (rel.startsWith('src/utils/') || rel.startsWith('src/themes/') || rel.startsWith('src/styles/') || rel.startsWith('src/workers/')) {
            for (const dep of extractFileDependencies(rel, text, prodSet, { runtimeOnly: false })) {
                if (dep.startsWith('src/components/') || dep.startsWith('src/extension/')) {
                    layerViolations.push({ from: rel, to: dep });
                }
            }
        }
    }

    let sccIdx = 0;
    const indices = new Map();
    const lowlink = new Map();
    const onStack = new Set();
    const stack = [];
    const runtimeCycles = [];

    const strongConnect = (v) => {
        indices.set(v, sccIdx);
        lowlink.set(v, sccIdx);
        sccIdx++;
        stack.push(v);
        onStack.add(v);

        for (const w of runtimeGraph.get(v) ?? []) {
            if (!indices.has(w)) {
                strongConnect(w);
                lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
            } else if (onStack.has(w)) {
                lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
            }
        }

        if (lowlink.get(v) === indices.get(v)) {
            const scc = [];
            while (stack.length > 0) {
                const w = stack.pop();
                onStack.delete(w);
                scc.push(w);
                if (w === v) break;
            }
            if (scc.length > 1) {
                runtimeCycles.push(scc.sort());
            }
        }
    };

    for (const rel of prodFiles) {
        if (!indices.has(rel)) strongConnect(rel);
    }

    return {
        checkedProdFiles: prodFiles.length,
        unreachableFiles,
        unusedExports,
        testOnlyDeadExports,
        deadCssVars,
        runtimeCycles,
        layerViolations,
    };
}

function main() {
    const result = runDeadCodeCheck();
    const totalIssues =
        result.unreachableFiles.length
        + result.unusedExports.length
        + result.testOnlyDeadExports.length
        + result.deadCssVars.length
        + result.runtimeCycles.length
        + result.layerViolations.length;

    if (process.argv.includes('--json')) {
        console.log(JSON.stringify(result, null, 2));
        process.exit(totalIssues > 0 ? 1 : 0);
    }

    if (totalIssues > 0) {
        console.error(`[check-dead-code] Found ${totalIssues} dead-code / architecture issue(s):`);
        for (const file of result.unreachableFiles) {
            console.error(`  - [unreachable-file] ${file}`);
        }
        for (const item of result.unusedExports) {
            console.error(`  - [unused-export] ${item.file}:${item.line} ${item.name}`);
        }
        for (const item of result.testOnlyDeadExports) {
            console.error(`  - [test-only-dead-export] ${item.file}:${item.line} ${item.name}`);
        }
        for (const item of result.deadCssVars) {
            console.error(`  - [unused-css-var] ${item.file} ${item.prop}`);
        }
        for (const cycle of result.runtimeCycles) {
            console.error(`  - [runtime-cycle] ${cycle.join(' <-> ')}`);
        }
        for (const v of result.layerViolations) {
            console.error(`  - [layer-violation] ${v.from} -> ${v.to}`);
        }
        process.exit(1);
    }

    console.log(`[check-dead-code] OK (${result.checkedProdFiles} production files verified: 0 unreachable files, 0 unused exports, 0 test-only dead exports, 0 dead CSS variables, 0 runtime cycles, 0 layer violations).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main();
}
