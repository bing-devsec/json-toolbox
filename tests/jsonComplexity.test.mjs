import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { build } from 'esbuild';

const bundle = await build({
    entryPoints: ['src/components/utils/jsonComplexity.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
});

const mod = { exports: {} };
runInNewContext(bundle.outputFiles[0].text, { module: mod, exports: mod.exports });
const {
    BASE_JSON_COMPLEXITY_THRESHOLDS,
    computeDepthAmplifier,
    detectDeviceCapabilityProfile,
    evaluateJsonComplexity,
    getEffectiveLargeCharThreshold,
    getJsonComplexityThresholds,
    isHeapUnderPressure,
} = mod.exports;

const GIB = 1024 * 1024 * 1024;
const MIB = 1024 * 1024;

test('detectDeviceCapabilityProfile classifies low, standard, and high capability devices accurately', () => {
    const lowRam = detectDeviceCapabilityProfile({ deviceMemory: 4, hardwareConcurrency: 8, jsHeapSizeLimit: 4 * GIB });
    assert.equal(lowRam.tier, 'low');
    assert.equal(lowRam.scale, 0.5);

    const lowCores = detectDeviceCapabilityProfile({ deviceMemory: 8, hardwareConcurrency: 4, jsHeapSizeLimit: 4 * GIB });
    assert.equal(lowCores.tier, 'low');
    assert.equal(lowCores.scale, 0.5);

    const lowHeap = detectDeviceCapabilityProfile({ deviceMemory: 8, hardwareConcurrency: 12, jsHeapSizeLimit: 1 * GIB });
    assert.equal(lowHeap.tier, 'low');
    assert.equal(lowHeap.scale, 0.5);

    const safariFallback = detectDeviceCapabilityProfile({});
    assert.equal(safariFallback.tier, 'standard');
    assert.equal(safariFallback.scale, 1);

    const midChrome = detectDeviceCapabilityProfile({ deviceMemory: 8, hardwareConcurrency: 8, jsHeapSizeLimit: 2.2 * GIB });
    assert.equal(midChrome.tier, 'standard');
    assert.equal(midChrome.scale, 1);

    const highDesktop = detectDeviceCapabilityProfile({ deviceMemory: 8, hardwareConcurrency: 12, jsHeapSizeLimit: 4 * GIB });
    assert.equal(highDesktop.tier, 'high');
    assert.equal(highDesktop.scale, 1.5);
});

test('getJsonComplexityThresholds scales size and line limits by device capability and caps hugeChars at 75 MiB', () => {
    const low = getJsonComplexityThresholds(detectDeviceCapabilityProfile({ deviceMemory: 4 }));
    assert.equal(low.mediumChars, 256 * 1024);
    assert.equal(low.largeChars, 6 * MIB);
    assert.equal(low.hugeChars, 30 * MIB);
    assert.equal(low.hugeLines, 1_500_000);
    assert.equal(low.largeDepth, BASE_JSON_COMPLEXITY_THRESHOLDS.largeDepth);

    const high = getJsonComplexityThresholds(detectDeviceCapabilityProfile({ deviceMemory: 8, hardwareConcurrency: 12 }));
    assert.equal(high.mediumChars, 768 * 1024);
    assert.equal(high.largeChars, 18 * MIB);
    assert.equal(high.hugeChars, 75 * MIB);
    assert.equal(high.hugeLines, 4_500_000);
});

test('evaluateJsonComplexity matches empirical tiers, targeted nesting degradation, heap pressure, and slow layout fallback', () => {
    const stdProfile = detectDeviceCapabilityProfile({});
    const lowProfile = detectDeviceCapabilityProfile({ deviceMemory: 4 });

    // Small: 256 KiB (262,144 bytes), 9999 lines, depth 5
    const small = evaluateJsonComplexity({ chars: 256 * 1024, lines: 9999, depth: 5 }, stdProfile);
    assert.equal(small.tier, 'small');
    assert.equal(small.useWorker, false);
    assert.equal(small.deferWrappedResize, false);

    // Medium: 782 KiB, 36k lines, depth 4
    const medium = evaluateJsonComplexity({ chars: 782 * 1024, lines: 36327, depth: 4 }, stdProfile);
    assert.equal(medium.tier, 'medium');
    assert.equal(medium.useWorker, true);
    assert.equal(medium.deferWrappedResize, true);
    assert.equal(medium.useTransferable, false);
    assert.equal(medium.degradeEditorVisuals, false);

    // Large: 15 MiB, 80k lines, depth 4
    const large15M = evaluateJsonComplexity({ chars: 15 * MIB, lines: 80353, depth: 4 }, stdProfile);
    assert.equal(large15M.tier, 'large');
    assert.equal(large15M.useStructuralScan, true);
    assert.equal(large15M.useTransferable, true);
    assert.equal(large15M.degradeEditorVisuals, false);

    // 38.5 MiB / 2M lines: large on standard (visuals kept), huge on low-spec 0.5x (visuals degraded)
    const twoMillionStd = evaluateJsonComplexity({ chars: Math.round(38.5 * MIB), lines: 2_000_017, depth: 5 }, stdProfile);
    assert.equal(twoMillionStd.tier, 'large');
    assert.equal(twoMillionStd.degradeEditorVisuals, false);
    const twoMillionLow = evaluateJsonComplexity({ chars: Math.round(38.5 * MIB), lines: 2_000_017, depth: 5 }, lowProfile);
    assert.equal(twoMillionLow.tier, 'huge');
    assert.equal(twoMillionLow.degradeEditorVisuals, true);

    // Huge: 58 MiB / 3,000,039 lines on standard
    const threeMillionStd = evaluateJsonComplexity({ chars: 58 * MIB, lines: 3_000_039, depth: 5 }, stdProfile);
    assert.equal(threeMillionStd.tier, 'huge');
    assert.equal(threeMillionStd.degradeEditorVisuals, true);

    // Targeted nesting-depth degradation: 21 KiB, 199 lines, depth 99 -> disables stickyScroll & bracket guides without killing minimap
    const deepSmall = evaluateJsonComplexity({ chars: 21086, lines: 199, depth: 99 }, stdProfile);
    assert.equal(deepSmall.degradeEditorVisuals, false);
    assert.equal(deepSmall.degradeStickyScroll, true);
    assert.equal(deepSmall.degradeBracketGuides, true);

    // Compound depth amplifier: 55k lines at depth 5 -> medium; 55k lines at depth 32 -> 55k * 1.6 = 88k effectiveLines -> large
    assert.equal(computeDepthAmplifier(5), 1);
    assert.equal(computeDepthAmplifier(32), 1.6);
    assert.equal(evaluateJsonComplexity({ chars: 400 * 1024, lines: 55_000, depth: 5 }, stdProfile).tier, 'medium');
    assert.equal(evaluateJsonComplexity({ chars: 400 * 1024, lines: 55_000, depth: 32 }, stdProfile).tier, 'large');

    // Heap pressure tightens effectiveLargeChars from 12 MiB down to 2 MiB
    assert.equal(isHeapUnderPressure({ usedJSHeapSize: 75, jsHeapSizeLimit: 100 }), true);
    assert.equal(isHeapUnderPressure({ usedJSHeapSize: 74, jsHeapSizeLimit: 100 }), false);
    assert.equal(getEffectiveLargeCharThreshold(getJsonComplexityThresholds(stdProfile), true), 2 * MIB);
    const pressured = evaluateJsonComplexity({ chars: 2.5 * MIB, lines: 1000, depth: 3, heapPressure: true }, stdProfile);
    assert.equal(pressured.memoryConstrained, true);
    assert.equal(pressured.useTransferable, true);
    assert.equal(pressured.useStructuralScan, true);
    assert.equal(pressured.tier, 'large');

    // Runtime slow layout self-calibration escalates deferWrappedResize even on small files
    const slowLayout = evaluateJsonComplexity({ chars: 1024, lines: 20, observedLayoutMs: 24 }, stdProfile);
    assert.equal(slowLayout.deferWrappedResize, true);
    const fastLayout = evaluateJsonComplexity({ chars: 1024, lines: 20, observedLayoutMs: 8 }, stdProfile);
    assert.equal(fastLayout.deferWrappedResize, false);

    // Single-line unsafe threshold remains orthogonal to file size tier
    const unsafeSingleLine = evaluateJsonComplexity({ chars: 250 * 1024, lines: 1, maxLineLength: 250 * 1024 }, stdProfile);
    assert.equal(unsafeSingleLine.tier, 'small');
    assert.equal(unsafeSingleLine.hasUnsafeLongLine, true);
});
