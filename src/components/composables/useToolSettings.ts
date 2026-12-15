// 工具设置（settings）持久化与自动保存 composable
//
// 集中管理 JsonTool 中所有写入 localStorage 的用户偏好：
// - 字段默认值集中在 defaultSettings；
// - loadSettings 在创建时读取 localStorage 并与默认值合并；
// - saveSettings 在初始化阶段（isInitializing）抑制写入，避免 watch 触发的早期噪声；
// - 一个 deep watch 监听所有字段，发生变化时自动调用 saveSettings；
// - 暴露 markInitialized() 给 onMounted 末尾调用，正式开启持久化。

import { ref, watch, type Ref } from 'vue';

import { normalizeInterfaceStyle, type InterfaceStyle } from '../../themes/ids';

const SETTINGS_STORAGE_KEY = 'json-tool-settings';

export type SortMethod = 'dictionary' | 'length' | 'field';
export type SortOrder = 'asc' | 'desc';
export type JsonToolThemeMode = 'light' | 'dark';

export interface ButtonVisibility {
    compress: boolean;
    escape: boolean;
    unescape: boolean;
    dataConvert: boolean;
    masking: boolean;
    sort: boolean;
    archive: boolean;
    diff: boolean;
    format?: boolean;
    collapse?: boolean;
}

export interface PersistedSettings {
    buttonVisibility: ButtonVisibility;
    recursiveUnescape: boolean;
    /**
     * 为兼容既有用户配置，持久化键名仍保留为 `wordWrap`。
     * 注意其历史语义是反转的：`true` 表示启用单行横向滚动，`false` 表示在视口内自动换行。
     */
    wordWrap: boolean;
    doubleClickSelectString: boolean;
    fontSize: number;
    syncScrollEnabled: boolean;
    showMinimap: boolean;
    enableDiagnostics: boolean;
    indentSize: number;
    encodingMode: boolean;
    arrayNewLine: boolean;
    repairOnFormat: boolean;
    sortMethod: SortMethod;
    sortOrder: SortOrder;
    diffSortArrays: boolean;
    stickyScroll: boolean;
    themeMode: JsonToolThemeMode;
    interfaceStyle: InterfaceStyle;
}

const defaultSettings: PersistedSettings = {
    buttonVisibility: {
        compress: true,
        escape: true,
        unescape: true,
        dataConvert: true,
        masking: true,
        sort: true,
        archive: true,
        diff: true,
    },
    recursiveUnescape: true,
    wordWrap: true,
    doubleClickSelectString: true,
    fontSize: 12,
    syncScrollEnabled: true,
    showMinimap: false,
    enableDiagnostics: true,
    indentSize: 4,
    encodingMode: false,
    arrayNewLine: true,
    repairOnFormat: false,
    sortMethod: 'dictionary',
    sortOrder: 'asc',
    diffSortArrays: false,
    stickyScroll: false,
    themeMode: 'light',
    interfaceStyle: 'default',
};

const asBoolean = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

const loadSettingsFromStorage = (): PersistedSettings => {
    let parsed: Record<string, unknown> | undefined;
    if (typeof window !== 'undefined') {
        try {
            const value: unknown = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) || 'null');
            if (value && typeof value === 'object' && !Array.isArray(value)) parsed = value as Record<string, unknown>;
        } catch {
            // 无法读取设置时使用默认偏好。
        }
    }
    const savedFontSize = parsed?.fontSize;
    const savedIndentSize = parsed?.indentSize;
    const savedSortMethod = parsed?.sortMethod;
    const savedSortOrder = parsed?.sortOrder;
    const savedButtons = parsed?.buttonVisibility;
    const buttonVisibility = savedButtons && typeof savedButtons === 'object' && !Array.isArray(savedButtons)
        ? Object.fromEntries(
            Object.entries(savedButtons).filter(
                ([key, value]) => typeof value === 'boolean' && (Object.hasOwn(defaultSettings.buttonVisibility, key) || key === 'format' || key === 'collapse'),
            ),
        )
        : {};
    // 只读取当前扩展支持的设置，旧版本和网页专用字段不再参与运行或保存。
    return {
        ...defaultSettings,
        recursiveUnescape: asBoolean(parsed?.recursiveUnescape, defaultSettings.recursiveUnescape),
        wordWrap: asBoolean(parsed?.wordWrap, defaultSettings.wordWrap),
        doubleClickSelectString: asBoolean(parsed?.doubleClickSelectString, defaultSettings.doubleClickSelectString),
        fontSize: savedFontSize === 12 || savedFontSize === 13 || savedFontSize === 14 ? savedFontSize : defaultSettings.fontSize,
        syncScrollEnabled: asBoolean(parsed?.syncScrollEnabled, defaultSettings.syncScrollEnabled),
        showMinimap: asBoolean(parsed?.showMinimap, defaultSettings.showMinimap),
        enableDiagnostics: asBoolean(parsed?.enableDiagnostics, defaultSettings.enableDiagnostics),
        indentSize: savedIndentSize === 2 || savedIndentSize === 4 || savedIndentSize === 8 ? savedIndentSize : defaultSettings.indentSize,
        encodingMode: asBoolean(parsed?.encodingMode, defaultSettings.encodingMode),
        arrayNewLine: asBoolean(parsed?.arrayNewLine, defaultSettings.arrayNewLine),
        repairOnFormat: asBoolean(parsed?.repairOnFormat, defaultSettings.repairOnFormat),
        sortMethod: savedSortMethod === 'dictionary' || savedSortMethod === 'length' || savedSortMethod === 'field' ? savedSortMethod : defaultSettings.sortMethod,
        sortOrder: savedSortOrder === 'asc' || savedSortOrder === 'desc' ? savedSortOrder : defaultSettings.sortOrder,
        diffSortArrays: asBoolean(parsed?.diffSortArrays, defaultSettings.diffSortArrays),
        stickyScroll: asBoolean(parsed?.stickyScroll, defaultSettings.stickyScroll),
        themeMode: parsed?.themeMode === 'dark' ? 'dark' : 'light',
        interfaceStyle: normalizeInterfaceStyle(parsed?.interfaceStyle as InterfaceStyle | undefined),
        buttonVisibility: {
            ...defaultSettings.buttonVisibility,
            ...buttonVisibility,
        },
    };
};

export interface UseToolSettingsReturn {
    // 持久化设置 ref
    indentSize: Ref<number>;
    recursiveUnescape: Ref<boolean>;
    wordWrap: Ref<boolean>;
    doubleClickSelectString: Ref<boolean>;
    fontSize: Ref<number>;
    arrayNewLine: Ref<boolean>;
    repairOnFormat: Ref<boolean>;
    showMinimap: Ref<boolean>;
    enableDiagnostics: Ref<boolean>;
    encodingMode: Ref<boolean>;
    sortMethod: Ref<SortMethod>;
    sortOrder: Ref<SortOrder>;
    diffSortArrays: Ref<boolean>;
    stickyScroll: Ref<boolean>;
    themeMode: Ref<JsonToolThemeMode>;
    interfaceStyle: Ref<InterfaceStyle>;
    buttonVisibility: Ref<ButtonVisibility>;
    syncScrollEnabled: Ref<boolean>;
    /** 始终保持数字字面量，保证无损格式化（禁止用户关闭） */
    preserveNumberLiterals: { readonly value: true };

    /** onMounted 末尾调用，结束初始化抑制并允许持久化 */
    markInitialized: () => void;
    /** 手动触发保存（一般无需调用，watch 会自动保存） */
    saveSettings: () => void;
}

export const useToolSettings = (): UseToolSettingsReturn => {
    const savedSettings = loadSettingsFromStorage();
    let isInitializing = true;

    const indentSize = ref(savedSettings.indentSize);
    const recursiveUnescape = ref(savedSettings.recursiveUnescape ?? true);
    const wordWrap = ref(savedSettings.wordWrap);
    const doubleClickSelectString = ref(savedSettings.doubleClickSelectString ?? defaultSettings.doubleClickSelectString);
    const fontSize = ref(savedSettings.fontSize);
    const arrayNewLine = ref(savedSettings.arrayNewLine);
    const repairOnFormat = ref(savedSettings.repairOnFormat === true);
    const preserveNumberLiterals = { value: true } as const;
    const showMinimap = ref(savedSettings.showMinimap ?? false);
    const enableDiagnostics = ref(savedSettings.enableDiagnostics ?? true);
    const encodingMode = ref(savedSettings.encodingMode ?? false);
    const sortMethod = ref<SortMethod>(savedSettings.sortMethod);
    const sortOrder = ref<SortOrder>(savedSettings.sortOrder);
    const diffSortArrays = ref(savedSettings.diffSortArrays ?? false);
    const stickyScroll = ref(savedSettings.stickyScroll ?? defaultSettings.stickyScroll);
    const themeMode = ref<JsonToolThemeMode>(savedSettings.themeMode === 'dark' ? 'dark' : 'light');
    const interfaceStyle = ref<InterfaceStyle>(normalizeInterfaceStyle(savedSettings.interfaceStyle));
    const buttonVisibility = ref<ButtonVisibility>(savedSettings.buttonVisibility);
    const syncScrollEnabled = ref(savedSettings.syncScrollEnabled ?? defaultSettings.syncScrollEnabled);

    const saveSettings = () => {
        if (typeof window === 'undefined' || isInitializing) return;
        const settingsToSave: PersistedSettings = {
            buttonVisibility: buttonVisibility.value,
            recursiveUnescape: recursiveUnescape.value,
            wordWrap: wordWrap.value,
            doubleClickSelectString: doubleClickSelectString.value,
            fontSize: fontSize.value,
            syncScrollEnabled: syncScrollEnabled.value,
            showMinimap: showMinimap.value,
            enableDiagnostics: enableDiagnostics.value,
            indentSize: indentSize.value,
            encodingMode: encodingMode.value,
            arrayNewLine: arrayNewLine.value,
            repairOnFormat: repairOnFormat.value,
            sortMethod: sortMethod.value,
            sortOrder: sortOrder.value,
            diffSortArrays: diffSortArrays.value,
            stickyScroll: stickyScroll.value,
            themeMode: themeMode.value,
            interfaceStyle: interfaceStyle.value,
        };
        try {
            localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settingsToSave));
        } catch {
            // localStorage 写入失败时静默忽略（如隐私模式 / 容量超限）
        }
    };

    // 监听所有设置变化并自动保存
    watch(
        () => [
            buttonVisibility.value,
            recursiveUnescape.value,
            wordWrap.value,
            doubleClickSelectString.value,
            fontSize.value,
            syncScrollEnabled.value,
            showMinimap.value,
            enableDiagnostics.value,
            indentSize.value,
            encodingMode.value,
            arrayNewLine.value,
            repairOnFormat.value,
            sortMethod.value,
            sortOrder.value,
            diffSortArrays.value,
            stickyScroll.value,
            themeMode.value,
            interfaceStyle.value,
        ],
        () => {
            saveSettings();
        },
        { deep: true },
    );

    const markInitialized = () => {
        isInitializing = false;
    };

    return {
        indentSize,
        recursiveUnescape,
        wordWrap,
        doubleClickSelectString,
        fontSize,
        arrayNewLine,
        repairOnFormat,
        showMinimap,
        enableDiagnostics,
        encodingMode,
        sortMethod,
        sortOrder,
        diffSortArrays,
        stickyScroll,
        themeMode,
        interfaceStyle,
        buttonVisibility,
        syncScrollEnabled,
        preserveNumberLiterals,
        markInitialized,
        saveSettings,
    };
};

export type ToolSettingsState = ReturnType<typeof useToolSettings>;
export type SettingsDialogModel = Pick<
    ToolSettingsState,
    | 'buttonVisibility'
    | 'interfaceStyle'
    | 'themeMode'
    | 'fontSize'
    | 'indentSize'
    | 'enableDiagnostics'
    | 'wordWrap'
    | 'doubleClickSelectString'
    | 'syncScrollEnabled'
    | 'stickyScroll'
    | 'showMinimap'
    | 'encodingMode'
    | 'arrayNewLine'
    | 'repairOnFormat'
    | 'recursiveUnescape'
    | 'sortMethod'
    | 'sortOrder'
    | 'diffSortArrays'
>;
