export type DeviceCapabilityTier = 'low' | 'standard' | 'high';
export type JsonComplexityTier = 'small' | 'medium' | 'large' | 'huge';

export interface DeviceCapabilityEnv {
    deviceMemory?: number;
    hardwareConcurrency?: number;
    jsHeapSizeLimit?: number;
}

export interface DeviceCapabilityProfile {
    tier: DeviceCapabilityTier;
    scale: number;
    deviceMemory?: number;
    hardwareConcurrency?: number;
    jsHeapSizeLimit?: number;
}

export interface JsonComplexityThresholds {
    maxFileSize: number;
    unsafeLongLineChars: number;
    mediumChars: number;
    mediumLines: number;
    mediumDepth: number;
    wrappedResizeDeferChars: number;
    wrappedResizeDeferLines: number;
    largeChars: number;
    largeLines: number;
    largeDepth: number;
    hugeChars: number;
    hugeLines: number;
    hugeDepth: number;
    heapPressureRatio: number;
    heapPressureLargeChars: number;
    slowLayoutMs: number;
}

export interface JsonComplexityMetrics {
    chars: number;
    lines: number;
    depth?: number;
    maxLineLength?: number;
    observedLayoutMs?: number;
    heapPressure?: boolean;
}

export interface JsonComplexityAssessment {
    tier: JsonComplexityTier;
    deviceTier: DeviceCapabilityTier;
    depthAmplifier: number;
    effectiveLines: number;
    effectiveLargeChars: number;
    memoryConstrained: boolean;
    deferWrappedResize: boolean;
    degradeEditorVisuals: boolean;
    degradeStickyScroll: boolean;
    degradeBracketGuides: boolean;
    useWorker: boolean;
    useStructuralScan: boolean;
    useTransferable: boolean;
    hasUnsafeLongLine: boolean;
}

export const JSON_MAX_FILE_SIZE = 100 * 1024 * 1024;
export const JSON_UNSAFE_LONG_LINE_CHARS = 200_000;
const GIB = 1024 * 1024 * 1024;

export const BASE_JSON_COMPLEXITY_THRESHOLDS: Readonly<JsonComplexityThresholds> = {
    maxFileSize: JSON_MAX_FILE_SIZE,
    unsafeLongLineChars: JSON_UNSAFE_LONG_LINE_CHARS,
    mediumChars: 512 * 1024,
    mediumLines: 10_000,
    mediumDepth: 24,
    wrappedResizeDeferChars: 256 * 1024,
    wrappedResizeDeferLines: 10_000,
    largeChars: 12 * 1024 * 1024,
    largeLines: 80_000,
    largeDepth: 48,
    hugeChars: 60 * 1024 * 1024,
    hugeLines: 3_000_000,
    hugeDepth: 80,
    heapPressureRatio: 0.75,
    heapPressureLargeChars: 2 * 1024 * 1024,
    slowLayoutMs: 24,
};

interface BrowserPerformanceMemory {
    usedJSHeapSize?: number;
    jsHeapSizeLimit?: number;
}

const readBrowserMemoryInfo = (): BrowserPerformanceMemory | undefined =>
    typeof performance !== 'undefined' ? (performance as unknown as { memory?: BrowserPerformanceMemory }).memory : undefined;

const readBrowserCapabilityEnv = (): DeviceCapabilityEnv => {
    const nav = typeof navigator !== 'undefined'
        ? (navigator as Navigator & { deviceMemory?: number })
        : undefined;
    const mem = readBrowserMemoryInfo();
    return {
        deviceMemory: typeof nav?.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory) ? nav.deviceMemory : undefined,
        hardwareConcurrency: typeof nav?.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : undefined,
        jsHeapSizeLimit: typeof mem?.jsHeapSizeLimit === 'number' && Number.isFinite(mem.jsHeapSizeLimit) ? mem.jsHeapSizeLimit : undefined,
    };
};

export const detectDeviceCapabilityProfile = (env?: DeviceCapabilityEnv): DeviceCapabilityProfile => {
    const resolved = env ?? readBrowserCapabilityEnv();
    const { deviceMemory, hardwareConcurrency, jsHeapSizeLimit } = resolved;

    if (
        (deviceMemory !== undefined && deviceMemory <= 4) ||
        (hardwareConcurrency !== undefined && hardwareConcurrency <= 4) ||
        (jsHeapSizeLimit !== undefined && jsHeapSizeLimit < 1.5 * GIB)
    ) {
        return { tier: 'low', scale: 0.5, deviceMemory, hardwareConcurrency, jsHeapSizeLimit };
    }

    if (
        deviceMemory !== undefined &&
        deviceMemory >= 8 &&
        hardwareConcurrency !== undefined &&
        hardwareConcurrency >= 10 &&
        (jsHeapSizeLimit === undefined || jsHeapSizeLimit >= 3.5 * GIB)
    ) {
        return { tier: 'high', scale: 1.5, deviceMemory, hardwareConcurrency, jsHeapSizeLimit };
    }

    return { tier: 'standard', scale: 1, deviceMemory, hardwareConcurrency, jsHeapSizeLimit };
};

export const getJsonComplexityThresholds = (profile: DeviceCapabilityProfile = detectDeviceCapabilityProfile()): JsonComplexityThresholds => ({
    maxFileSize: BASE_JSON_COMPLEXITY_THRESHOLDS.maxFileSize,
    unsafeLongLineChars: BASE_JSON_COMPLEXITY_THRESHOLDS.unsafeLongLineChars,
    mediumChars: Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.mediumChars * profile.scale),
    mediumLines: Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.mediumLines * profile.scale),
    mediumDepth: BASE_JSON_COMPLEXITY_THRESHOLDS.mediumDepth,
    wrappedResizeDeferChars: Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.wrappedResizeDeferChars * profile.scale),
    wrappedResizeDeferLines: Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.wrappedResizeDeferLines * profile.scale),
    largeChars: Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.largeChars * profile.scale),
    largeLines: Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.largeLines * profile.scale),
    largeDepth: BASE_JSON_COMPLEXITY_THRESHOLDS.largeDepth,
    hugeChars: Math.min(75 * 1024 * 1024, Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.hugeChars * profile.scale)),
    hugeLines: Math.round(BASE_JSON_COMPLEXITY_THRESHOLDS.hugeLines * profile.scale),
    hugeDepth: BASE_JSON_COMPLEXITY_THRESHOLDS.hugeDepth,
    heapPressureRatio: BASE_JSON_COMPLEXITY_THRESHOLDS.heapPressureRatio,
    heapPressureLargeChars: BASE_JSON_COMPLEXITY_THRESHOLDS.heapPressureLargeChars,
    slowLayoutMs: BASE_JSON_COMPLEXITY_THRESHOLDS.slowLayoutMs,
});

let cachedRuntimeProfile: DeviceCapabilityProfile | null = null;
let cachedRuntimeThresholds: JsonComplexityThresholds | null = null;

export const getRuntimeDeviceCapabilityProfile = (): DeviceCapabilityProfile => {
    if (typeof window === 'undefined') return detectDeviceCapabilityProfile({});
    if (!cachedRuntimeProfile) cachedRuntimeProfile = detectDeviceCapabilityProfile();
    return cachedRuntimeProfile;
};

export const getRuntimeJsonComplexityThresholds = (): JsonComplexityThresholds => {
    if (typeof window === 'undefined') return getJsonComplexityThresholds(detectDeviceCapabilityProfile({}));
    if (!cachedRuntimeThresholds) cachedRuntimeThresholds = getJsonComplexityThresholds(getRuntimeDeviceCapabilityProfile());
    return cachedRuntimeThresholds;
};

export const isHeapUnderPressure = (memory?: BrowserPerformanceMemory | null, ratio: number = BASE_JSON_COMPLEXITY_THRESHOLDS.heapPressureRatio): boolean => {
    const mem = memory === undefined ? readBrowserMemoryInfo() : memory;
    return Boolean(
        mem &&
        typeof mem.usedJSHeapSize === 'number' &&
        typeof mem.jsHeapSizeLimit === 'number' &&
        mem.jsHeapSizeLimit > 0 &&
        mem.usedJSHeapSize / mem.jsHeapSizeLimit >= ratio,
    );
};

export const getEffectiveLargeCharThreshold = (thresholds: JsonComplexityThresholds = getRuntimeJsonComplexityThresholds(), heapPressure: boolean = isHeapUnderPressure(undefined, thresholds.heapPressureRatio)): number =>
    heapPressure ? Math.min(thresholds.largeChars, thresholds.heapPressureLargeChars) : thresholds.largeChars;

export const computeDepthAmplifier = (depth: number = 0): number => {
    const safeDepth = Number.isFinite(depth) && depth > 0 ? depth : 0;
    if (safeDepth <= 12) return 1;
    return 1 + Math.min(1.5, (safeDepth - 12) * 0.03);
};

export const evaluateJsonComplexity = (metrics: JsonComplexityMetrics, profile: DeviceCapabilityProfile = getRuntimeDeviceCapabilityProfile(), thresholds: JsonComplexityThresholds = getJsonComplexityThresholds(profile)): JsonComplexityAssessment => {
    const chars = Math.max(0, Number.isFinite(metrics.chars) ? metrics.chars : 0);
    const lines = Math.max(0, Number.isFinite(metrics.lines) ? metrics.lines : 0);
    const depth = Math.max(0, Number.isFinite(metrics.depth) ? metrics.depth! : 0);
    const maxLineLength = Math.max(0, Number.isFinite(metrics.maxLineLength) ? metrics.maxLineLength! : 0);
    const observedLayoutMs = Math.max(0, Number.isFinite(metrics.observedLayoutMs) ? metrics.observedLayoutMs! : 0);

    const depthAmplifier = computeDepthAmplifier(depth);
    const effectiveLines = Math.round(lines * depthAmplifier);
    const heapPressure = metrics.heapPressure ?? isHeapUnderPressure(undefined, thresholds.heapPressureRatio);
    const effectiveLargeChars = getEffectiveLargeCharThreshold(thresholds, heapPressure);

    const degradeEditorVisuals = chars > thresholds.hugeChars || effectiveLines > thresholds.hugeLines;
    const degradeStickyScroll = degradeEditorVisuals || depth >= thresholds.largeDepth;
    const degradeBracketGuides = degradeEditorVisuals || depth >= thresholds.hugeDepth;
    const memoryConstrained = chars >= effectiveLargeChars;
    const deferWrappedResize = chars > thresholds.wrappedResizeDeferChars || effectiveLines > thresholds.wrappedResizeDeferLines || observedLayoutMs >= thresholds.slowLayoutMs;
    const useWorker = chars >= thresholds.mediumChars || effectiveLines >= thresholds.mediumLines || depth >= thresholds.mediumDepth;
    const useStructuralScan = chars > effectiveLargeChars;
    const useTransferable = chars >= effectiveLargeChars;
    const hasUnsafeLongLine = maxLineLength > thresholds.unsafeLongLineChars;

    let tier: JsonComplexityTier = 'small';
    if (degradeEditorVisuals) tier = 'huge';
    else if (chars >= effectiveLargeChars || effectiveLines >= thresholds.largeLines || depth >= thresholds.largeDepth) tier = 'large';
    else if (useWorker) tier = 'medium';

    return {
        tier,
        deviceTier: profile.tier,
        depthAmplifier,
        effectiveLines,
        effectiveLargeChars,
        memoryConstrained,
        deferWrappedResize,
        degradeEditorVisuals,
        degradeStickyScroll,
        degradeBracketGuides,
        useWorker,
        useStructuralScan,
        useTransferable,
        hasUnsafeLongLine,
    };
};
