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

const WEB_SCAN_DIRS = ['components', 'composables', 'utils', 'assets', 'plugins', 'pages', 'server', 'types'];
const EXT_SCAN_DIRS = ['src', 'public'];

const TIER2_NORMALIZED_FILES = new Set([
    'components/composables/useJsonArchives.ts',
    'components/dialogs/AppearanceSettings.vue',
    'components/dialogs/DialogCloseButton.vue',
    'components/dialogs/JsonToolFloatingMascot.vue',
    'components/utils/jsonToolMessageBoxStyles.ts',
    'components/workbench/JsonToolDiffPane.vue',
    'components/workbench/styles/normalPane.css',
    'components/workbench/styles/toolbar.css',
    'components/workbench/useEditorLongLineGuard.ts',
    'components/workbench/useWorkbenchFileImport.ts',
    'themes/brutal/controls.css',
    'themes/controlContract.css',
    'themes/default/workbench.css',
    'themes/glass/controls.css',
    'themes/ide/base.css',
    'themes/ide/controls.css',
    'themes/lazyRegistry.ts',
    'themes/paper/base.css',
    'themes/paper/controls.css',
    'themes/styles.ts',
    'utils/jsonToolMessage.css',
    'utils/overlayScrollbarCompatibility.ts',
]);

const TIER3_PLATFORM_DIVERGENT_FILES = new Set([
    'assets/overlay-scrollbars-custom.css',
    'components/JsonToolEditorSkeleton.vue',
    'components/composables/editorContextMenuHandlers.ts',
    'components/composables/useDiffMode.ts',
    'components/composables/useJsonToolSettingsDialog.ts',
    'components/composables/useToolSettings.ts',
    'components/dialogs/ArchiveNameDialog.vue',
    'components/dialogs/BatchAffixDialog.vue',
    'components/dialogs/DataMaskingBuiltinPanel.vue',
    'components/dialogs/DataMaskingDialog.vue',
    'components/dialogs/DataMaskingManageRulesDialog.vue',
    'components/dialogs/DataMaskingPathHelpDialog.vue',
    'components/dialogs/JsonSortFeature.vue',
    'components/dialogs/JsonToolFloatingActions.vue',
    'components/dialogs/JsonToolTipsDialog.vue',
    'components/dialogs/SettingsDialog.vue',
    'components/utils/i18n/floatingActions.ts',
    'components/utils/i18n/settings.ts',
    'components/utils/i18n/workbench.ts',
    'components/utils/i18n/workbenchEn.ts',
    'components/utils/i18n/workbenchZh.ts',
    'components/utils/jsonToolLocaleTransition.ts',
    'components/utils/loadJsonToolWorkbench.ts',
    'components/utils/monaco/editorHttpLinkController.ts',
    'components/utils/monaco/monacoThemes.ts',
    'components/workbench/JsonToolArchiveSidebar.vue',
    'components/workbench/JsonToolToolbar.vue',
    'components/workbench/context.ts',
    'components/workbench/styles/shell.css',
    'components/workbench/useWorkbenchActions.ts',
    'components/workbench/useWorkbenchArchiveActions.ts',
    'components/workbench/useWorkbenchEditors.ts',
    'components/workbench/useWorkbenchLayoutAndTabs.ts',
    'components/workbench/useWorkbenchShellFeatures.ts',
    'themes/brutal/base.css',
    'themes/early.ts',
    'themes/glass/base.css',
    'themes/nonDefaultBase.css',
    'themes/useInterfaceTheme.ts',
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
    if (side === 'web') {
        if (rel.startsWith('components/themes/')) return 'themes/' + rel.slice('components/themes/'.length);
        return rel;
    }
    if (rel.startsWith('src/themes/')) return 'themes/' + rel.slice('src/themes/'.length);
    if (rel.startsWith('src/')) return rel.slice('src/'.length);
    return rel;
}

function normalizeLeadingImports(text) {
    const lines = text.split('\n');
    const bodyStart = lines.findIndex(line => line.trim() !== '' && !line.startsWith('import '));
    if (bodyStart <= 0) return text;
    const importLines = lines.slice(0, bodyStart).filter(line => line.startsWith('import ')).sort();
    return [...importLines, ...lines.slice(bodyStart)].join('\n');
}

function normalizeTier2Text(text, key, side) {
    let out = text;
    if (side === 'web') {
        out = out
            .replace(/~\/utils\/jsonToolMessage\.client/g, '@/utils/jsonToolMessage')
            .replace(/~\/utils\/jsonToolMessage/g, '@/utils/jsonToolMessage')
            .replace(/~\/assets\/overlay-scrollbars-custom\.css/g, '../assets/overlay-scrollbars-custom.css')
            .replace(/from '\.\.\/utils\/jsonToolLoadController'/g, "from '../components/utils/jsonToolLoadController'")
            .replace(/from '\.\.\/themes\//g, "from '../../themes/")
            .replace(/import '\.\.\/themes\//g, "import '../../themes/")
            .replace(/\.json-tool-theme-scope/g, 'body')
            .replace(/\.\.\/styles\/web-dialogs\.css/g, '../styles/dialogs.css');
    }
    if (key === 'utils/overlayScrollbarCompatibility.ts') {
        out = normalizeLeadingImports(out);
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
    let tier1Count = 0;
    let tier2Count = 0;
    let tier3Count = 0;

    // 检查列表配置完整性：无重叠、无过期条目
    for (const key of TIER2_NORMALIZED_FILES) {
        if (TIER3_PLATFORM_DIVERGENT_FILES.has(key)) errors.push(`[配置冲突] ${key} 同时存在于 Tier 2 与 Tier 3`);
        if (!pairedSet.has(key)) errors.push(`[过期白名单] Tier 2 条目不存在于双仓配对文件中：${key}`);
    }
    for (const key of TIER3_PLATFORM_DIVERGENT_FILES) {
        if (!pairedSet.has(key)) errors.push(`[过期白名单] Tier 3 条目不存在于双仓配对文件中：${key}`);
    }

    // 校验校验脚本自身在双仓保持一致
    const webScriptPath = path.join(webRoot, 'scripts/checks/check-cross-repo-sync.mjs');
    const extScriptPath = path.join(extRoot, 'scripts/check-cross-repo-sync.mjs');
    if (fs.existsSync(webScriptPath) && fs.existsSync(extScriptPath)) {
        if (sha256(fs.readFileSync(webScriptPath)) !== sha256(fs.readFileSync(extScriptPath))) {
            errors.push('[脚本自身漂移] scripts/checks/check-cross-repo-sync.mjs 与扩展端 scripts/check-cross-repo-sync.mjs 哈希不一致');
        }
    }

    // 逐文件执行三层校验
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
