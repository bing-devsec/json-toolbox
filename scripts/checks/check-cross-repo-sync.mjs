import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

// 跨仓一致性三层校验脚本：
// Tier 1（默认）：未列入白名单的同路径生产文件必须保持 SHA-256 逐字节一致。
// Tier 2（平台归一化）：允许固定平台导入路径或 CSS 作用域前缀差异，归一化后必须 SHA-256 一致。
// Tier 3（平台分支）：存在真实 Web/扩展专属逻辑分支的配对文件显式白名单。

const EXCLUDE_DIRS = new Set([
    'node_modules',
    '.git',
    '.nuxt',
    '.output',
    'dist',
    'release',
    'tests',
    'test',
    'docs',
    'reports',
    'scripts',
    'store',
    'store-assets',
    '.cache',
    'coverage',
]);

const WEB_SCAN_DIRS = ['components', 'composables', 'styles', 'themes', 'utils', 'workers', 'assets', 'plugins', 'pages', 'server', 'site', 'types'];
const EXT_SCAN_DIRS = ['src', 'public'];

const TIER2_NORMALIZED_FILES = new Set([
    'components/dialogs/ArchiveNameDialog.vue',
    'components/dialogs/BatchAffixDialog.vue',
    'components/dialogs/DialogCloseButton.vue',
    'components/dialogs/JsonSortFeature.vue',
    'components/dialogs/masking/DataMaskingDialog.vue',
    'components/dialogs/masking/DataMaskingManageRulesDialog.vue',
    'components/dialogs/masking/DataMaskingPathHelpDialog.vue',
    'components/workbench/diff/JsonToolDiffPane.vue',
    'components/workbench/editor/useEditorLongLineGuard.ts',
    'components/workbench/styles/normalPane.css',
    'components/workbench/styles/toolbar.css',
    'components/workbench/useWorkbenchConvertActions.ts',
    'components/workbench/useWorkbenchFileImport.ts',
    'components/workbench/useWorkbenchMaskingAndExport.ts',
    'composables/useJsonArchives.ts',
    'themes/base.css',
    'themes/brutal/controls.css',
    'themes/controlContract.css',
    'themes/default/workbench.css',
    'themes/glass/controls.css',
    'themes/ide/base.css',
    'themes/ide/controls.css',
    'themes/nonDefaultBase.css',
    'themes/paper/base.css',
    'themes/paper/controls.css',
    'utils/jsonToolMessage.css',
    'utils/jsonToolMessageBoxStyles.ts',
]);

const TIER3_PLATFORM_DIVERGENT_FILES = new Set([
    'components/JsonToolEditorSkeleton.vue',
    'components/dialogs/JsonToolTipsDialog.vue',
    'components/dialogs/settings/SettingsDialog.vue',
    'components/floating/JsonToolFloatingActions.vue',
    'components/loadJsonToolWorkbench.ts',
    'components/workbench/JsonToolToolbar.vue',
    'components/workbench/context.ts',
    'components/workbench/diff/useDiffMode.ts',
    'components/workbench/editor/useWorkbenchEditors.ts',
    'components/workbench/editor/workbenchEditorSetup.ts',
    'components/workbench/styles/shell.css',
    'components/workbench/useWorkbenchActions.ts',
    'components/workbench/useWorkbenchArchiveActions.ts',
    'components/workbench/useWorkbenchLayoutAndTabs.ts',
    'components/workbench/useWorkbenchShellFeatures.ts',
    'composables/useJsonToolSettingsDialog.ts',
    'composables/useToolSettings.ts',
    'themes/brutal/base.css',
    'themes/early.ts',
    'themes/glass/base.css',
    'themes/overlayTarget.ts',
    'themes/useInterfaceTheme.ts',
    'utils/i18n/floatingActions.ts',
    'utils/i18n/settings.ts',
    'utils/i18n/workbenchEn.ts',
    'utils/i18n/workbenchZh.ts',
    'utils/jsonToolLocaleTransition.ts',
]);

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function parseCliArgs(argv) {
    let webArg;
    let extArg;
    let strict = false;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--strict') strict = true;
        else if (arg === '--web' && argv[i + 1]) webArg = argv[++i];
        else if (arg === '--ext' && argv[i + 1]) extArg = argv[++i];
    }
    return { webArg, extArg, strict };
}

function isWebRepo(dir) {
    return fs.existsSync(path.join(dir, 'nuxt.config.ts')) && fs.existsSync(path.join(dir, 'components'));
}

function isExtRepo(dir) {
    return fs.existsSync(path.join(dir, 'public/manifest.json')) && fs.existsSync(path.join(dir, 'src'));
}

function resolveRepoRoots(cwd, cli) {
    let webRoot = cli.webArg || process.env.JSON_WEB_DIR || '';
    let extRoot = cli.extArg || process.env.JSON_TOOLBOX_DIR || '';
    if (!webRoot || !extRoot) {
        if (isWebRepo(cwd)) {
            webRoot ||= cwd;
            extRoot ||= path.resolve(cwd, '..', 'json-toolbox');
        } else if (isExtRepo(cwd)) {
            extRoot ||= cwd;
            webRoot ||= path.resolve(cwd, '..', 'json-web');
        } else {
            webRoot ||= path.resolve(cwd, 'json-web');
            extRoot ||= path.resolve(cwd, 'json-toolbox');
        }
    }
    return {
        webRoot: path.resolve(webRoot),
        extRoot: path.resolve(extRoot),
    };
}

function walkProductionFiles(root, dirs) {
    const out = [];
    const walk = (absDir, relPrefix) => {
        if (!fs.existsSync(absDir)) return;
        for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
            if (entry.name.startsWith('.DS_Store')) continue;
            if (entry.isDirectory()) {
                if (EXCLUDE_DIRS.has(entry.name)) continue;
                walk(path.join(absDir, entry.name), relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
            } else if (entry.isFile()) {
                if (entry.name.endsWith('.md')) continue;
                out.push({
                    rel: relPrefix ? `${relPrefix}/${entry.name}` : entry.name,
                    abs: path.join(absDir, entry.name),
                });
            }
        }
    };
    for (const dir of dirs) walk(path.join(root, dir), dir);
    return out;
}

function toCanonicalKey(side, rel) {
    if (side === 'web') return rel;
    if (rel.startsWith('src/')) return rel.slice('src/'.length);
    return rel;
}

function normalizeTier2Text(text, _key, side) {
    let out = text;
    if (side === 'web') {
        out = out
            .replace(/~\/utils\/jsonToolMessage\.client/g, '@/utils/jsonToolMessage')
            .replace(/~\/utils\/jsonToolMessage/g, '@/utils/jsonToolMessage')
            .replace(/\.json-tool-theme-scope/g, 'body')
            .replace(/((?:\.\.\/)+)styles\/web-dialogs\.css/g, '$1styles/dialogs.css')
            .replace(/\bjson-tool-web-dialog\b/g, 'json-tool-dialog');
    }
    return out;
}

function findFirstDiffLines(aText, bText, limit = 3) {
    const aLines = aText.split('\n');
    const bLines = bText.split('\n');
    const maxLen = Math.max(aLines.length, bLines.length);
    const diffs = [];
    for (let i = 0; i < maxLen && diffs.length < limit; i++) {
        if (aLines[i] !== bLines[i]) {
            diffs.push(`  L${i + 1}: web=${JSON.stringify(aLines[i] ?? '<EOF>')} | ext=${JSON.stringify(bLines[i] ?? '<EOF>')}`);
        }
    }
    return diffs;
}

function main() {
    const cli = parseCliArgs(process.argv.slice(2));
    const { webRoot, extRoot } = resolveRepoRoots(process.cwd(), cli);
    const webOk = isWebRepo(webRoot);
    const extOk = isExtRepo(extRoot);

    if (!webOk || !extOk) {
        const missing = !webOk ? webRoot : extRoot;
        const msg = `[check:sync] 未找到配对仓库目录：${missing}`;
        if (cli.strict) {
            console.error(msg);
            process.exit(1);
        }
        console.warn(`${msg}（非严格模式已跳过）`);
        return;
    }

    const webMap = new Map(walkProductionFiles(webRoot, WEB_SCAN_DIRS).map(item => [toCanonicalKey('web', item.rel), item]));
    const extMap = new Map(walkProductionFiles(extRoot, EXT_SCAN_DIRS).map(item => [toCanonicalKey('ext', item.rel), item]));

    const pairedKeys = [...webMap.keys()].filter(key => extMap.has(key)).sort();
    const pairedSet = new Set(pairedKeys);

    const errors = [];

    const STRICT_MIRROR_PREFIXES = [
        'components/dialogs/',
        'components/floating/',
        'components/workbench/',
        'composables/',
        'utils/convert/',
        'utils/diff/',
        'utils/dom/',
        'utils/i18n/',
        'utils/jsonEngine/',
        'utils/masking/',
        'utils/monaco/',
        'utils/repair/',
        'utils/sort/',
        'utils/storage/',
        'utils/structure/',
        'workers/',
    ];
    for (const key of [...webMap.keys()].sort()) {
        if (STRICT_MIRROR_PREFIXES.some(prefix => key.startsWith(prefix)) && !extMap.has(key)) {
            errors.push(`[单边漏同步] Web 共享目录存在未同步到扩展端的文件：${key}`);
        }
    }
    for (const key of [...extMap.keys()].sort()) {
        if (STRICT_MIRROR_PREFIXES.some(prefix => key.startsWith(prefix)) && !webMap.has(key)) {
            errors.push(`[单边漏同步] 扩展端共享目录存在未同步到 Web 端的文件：${key}`);
        }
    }

    let tier1Count = 0;
    let tier2Count = 0;
    let tier3Count = 0;

    for (const key of TIER2_NORMALIZED_FILES) {
        if (TIER3_PLATFORM_DIVERGENT_FILES.has(key)) errors.push(`[配置冲突] ${key} 同时存在于 Tier 2 与 Tier 3`);
        if (!pairedSet.has(key)) errors.push(`[过期白名单] Tier 2 条目不存在于双仓配对文件中：${key}`);
    }
    for (const key of TIER3_PLATFORM_DIVERGENT_FILES) {
        if (!pairedSet.has(key)) errors.push(`[过期白名单] Tier 3 条目不存在于双仓配对文件中：${key}`);
    }

    const webScriptPath = path.join(webRoot, 'scripts/checks/check-cross-repo-sync.mjs');
    const extScriptPath = path.join(extRoot, 'scripts/checks/check-cross-repo-sync.mjs');
    if (fs.existsSync(webScriptPath) && fs.existsSync(extScriptPath)) {
        if (sha256(fs.readFileSync(webScriptPath)) !== sha256(fs.readFileSync(extScriptPath))) {
            errors.push('[脚本自身漂移] scripts/checks/check-cross-repo-sync.mjs 与扩展端 scripts/checks/check-cross-repo-sync.mjs 哈希不一致');
        }
    }

    const SHARED_EXACT_DEPENDENCIES = [
        '@element-plus/icons-vue',
        'diff',
        'element-plus',
        'histogram-diff',
        'js-base64',
        'js-yaml',
        'jsonc-parser',
        'jsonrepair',
        'monaco-editor',
    ];
    const webPkg = JSON.parse(fs.readFileSync(path.join(webRoot, 'package.json'), 'utf8'));
    const extPkg = JSON.parse(fs.readFileSync(path.join(extRoot, 'package.json'), 'utf8'));
    for (const dep of SHARED_EXACT_DEPENDENCIES) {
        const webVer = webPkg.dependencies?.[dep];
        const extVer = extPkg.dependencies?.[dep];
        if (webVer !== extVer) {
            errors.push(`[共享依赖版本漂移] ${dep}: web=${JSON.stringify(webVer)} !== ext=${JSON.stringify(extVer)}`);
        }
    }
    const stripRange = v => String(v ?? '').replace(/^[\^~]/, '');
    if (stripRange(webPkg.dependencies?.vue).split('.').slice(0, 2).join('.') !== stripRange(extPkg.dependencies?.vue).split('.').slice(0, 2).join('.')) {
        errors.push(`[共享依赖版本漂移] vue 主次版本不一致: web=${webPkg.dependencies?.vue} !== ext=${extPkg.dependencies?.vue}`);
    }

    for (const key of pairedKeys) {
        const webFile = webMap.get(key);
        const extFile = extMap.get(key);
        const webBuf = fs.readFileSync(webFile.abs);
        const extBuf = fs.readFileSync(extFile.abs);
        const rawIdentical = sha256(webBuf) === sha256(extBuf);

        if (TIER2_NORMALIZED_FILES.has(key)) {
            if (rawIdentical) {
                errors.push(`[可升级 Tier 1] ${key} 已逐字节一致，请从 Tier 2 列表移除`);
                continue;
            }
            const webNorm = normalizeTier2Text(webBuf.toString('utf8'), key, 'web');
            const extNorm = normalizeTier2Text(extBuf.toString('utf8'), key, 'ext');
            if (sha256(Buffer.from(webNorm, 'utf8')) !== sha256(Buffer.from(extNorm, 'utf8'))) {
                const detail = findFirstDiffLines(webNorm, extNorm).join('\n');
                errors.push(`[Tier 2 归一化不一致] ${key}\n${detail}`);
                continue;
            }
            tier2Count++;
        } else if (TIER3_PLATFORM_DIVERGENT_FILES.has(key)) {
            if (rawIdentical) {
                errors.push(`[可升级 Tier 1] ${key} 已逐字节一致，请从 Tier 3 列表移除`);
                continue;
            }
            tier3Count++;
        } else {
            if (!rawIdentical) {
                const isUtf8Text = !/\.(png|jpg|jpeg|woff2?|ttf|ico)$/i.test(key);
                const detail = isUtf8Text ? `\n${findFirstDiffLines(webBuf.toString('utf8'), extBuf.toString('utf8')).join('\n')}` : '';
                errors.push(`[Tier 1 SHA-256 不一致] ${webFile.rel} <-> ${extFile.rel}${detail}`);
                continue;
            }
            tier1Count++;
        }
    }

    if (errors.length > 0) {
        console.error(`[check:sync] 校验失败（共 ${errors.length} 项问题）：`);
        for (const item of errors) console.error(item);
        process.exit(1);
    }

    console.log(
        `[check:sync] 通过：共 ${pairedKeys.length} 组配对文件（Tier 1 严格一致 ${tier1Count}，Tier 2 归一化一致 ${tier2Count}，Tier 3 平台白名单 ${tier3Count}）`,
    );
}

main();
