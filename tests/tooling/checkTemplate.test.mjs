import assert from 'node:assert/strict';
import test from 'node:test';

import { auditVueTemplate, fixVueTemplate } from '../../scripts/checks/check-template.mjs';

test('auditVueTemplate flags self-closing non-void elements and fixVueTemplate converts them to compact paired tags', () => {
    const source = `<template>
    <div class="box">
        <span class="dot" />
        <el-input v-model="val" />
        <slot />
        <svg viewBox="0 0 10 10"><path d="M0 0h10" /></svg>
        <input type="file" />
        <br />
    </div>
</template>
`;
    const issues = auditVueTemplate('Sample.vue', source);
    assert.deepEqual(
        issues.map((i) => `${i.tag}:${i.kind}`),
        ['span:self-closing', 'el-input:self-closing', 'slot:self-closing', 'path:self-closing'],
    );

    const fixed = fixVueTemplate('Sample.vue', source);
    assert.deepEqual(auditVueTemplate('Sample.vue', fixed), []);
    assert.equal(fixed.includes('<span class="dot"></span>'), true);
    assert.equal(fixed.includes('<el-input v-model="val"></el-input>'), true);
    assert.equal(fixed.includes('<slot></slot>'), true);
    assert.equal(fixed.includes('<path d="M0 0h10"></path>'), true);
    assert.equal(fixed.includes('<input type="file" />'), true);
    assert.equal(fixed.includes('<br />'), true);
});

test('auditVueTemplate rejects void element closing tags', () => {
    const source = `<template>
    <div><input type="text"></input></div>
</template>
`;
    const issues = auditVueTemplate('VoidBad.vue', source);
    assert.equal(issues.some((i) => i.tag === 'input' && i.kind === 'void-closing-tag'), true);

    const fixed = fixVueTemplate('VoidBad.vue', source);
    assert.deepEqual(auditVueTemplate('VoidBad.vue', fixed), []);
    assert.equal(fixed.includes('</input>'), false);
});

test('auditVueTemplate enforces 160-char width wrapping, auto-collapses short tags, and aligns long multi-line empty closing', () => {
    const source = `<template>
    <div>
        <el-button id="long-a" class="very-long-button-class-name" size="small" type="primary" data-action="submit-very-long-form-action" @click="handleLongActionSubmit">Go</el-button>
        <p
            v-if="feedback"
            class="mobile-quick-status"
            :class="{ 'is-error': hasError }"
            role="status">{{ feedback }}</p>
        <el-input
            id="affix-prefix-input"
            ref="prefixInputRef"
            v-model="affixPrefixValue"
            class="affix-row-input"
            size="default"
            :disabled="affixPrefixMode === 'none'"
            :placeholder="prefixPlaceholder"
            clearable
            @keydown.enter="handleApply" />
        <el-input
            id="compact-multiline"
            v-model="compactValue"></el-input>
        <div id="first"
            class="mixed-very-long-container-class-name" data-long-attribute="some-extremely-long-attribute-value-to-exceed-one-hundred-sixty-characters" data-x="1"
            ></div>
        <button
            type="button"
            :class="{
                active: isActive,
            }"
            @click="run">OK</button>
    </div>
</template>
`;
    const issues = auditVueTemplate('Attrs.vue', source);
    assert.equal(issues.some((i) => i.kind === 'single-line-too-long'), true);
    assert.equal(issues.some((i) => i.kind === 'unnecessary-multiline-open'), true);
    assert.equal(issues.some((i) => i.kind === 'empty-multiline-not-aligned'), true);
    assert.equal(issues.some((i) => i.kind === 'first-attr-not-wrapped'), true);
    assert.equal(issues.some((i) => i.kind === 'multiple-attrs-per-line'), true);
    assert.equal(issues.some((i) => i.kind === 'closing-bracket-new-line'), true);

    const fixed = fixVueTemplate('Attrs.vue', source);
    assert.deepEqual(auditVueTemplate('Attrs.vue', fixed), []);
    assert.equal(fixVueTemplate('Attrs.vue', fixed), fixed);
    assert.equal(fixed.includes('        <p v-if="feedback" class="mobile-quick-status" :class="{ \'is-error\': hasError }" role="status">{{ feedback }}</p>'), true);
    assert.equal(fixed.includes('        <el-input id="compact-multiline" v-model="compactValue"></el-input>'), true);
    assert.equal(fixed.includes('            @keydown.enter="handleApply">\n        </el-input>'), true);
    assert.equal(fixed.includes('            data-x="1">\n        </div>'), true);
    assert.equal(fixed.includes('                active: isActive,\n            }"\n            @click="run">OK</button>'), true);
});

test('auditVueTemplate enforces 4-space nesting indentation, comment/interpolation alignment, and over-indented root normalization', () => {
    const source = `<template>
            <div
                ref="workbenchRootRef"
                class="json-tool-theme-scope"
                :data-interface-style="interfaceStyle"
                :class="{ 'json-tool-theme-dark': themeMode === 'dark' }"
                :style="interfaceVariables">
            <div
                class="json-tool-root"
                :class="themeRootClass"
                :style="interfaceVariables"
                :data-keyboard-navigation="keyboardNavigation ? 'true' : undefined"
                @keydown.capture="keyboardNavigation = true">
                    <!-- header comment -->
                    {{ titleText }}
                <span>ok</span>
            </div>
            </div>
</template>
`;
    const issues = auditVueTemplate('Nesting.vue', source);
    assert.equal(issues.some((i) => i.kind === 'element-indent'), true);
    assert.equal(issues.some((i) => i.kind === 'attr-indent'), true);
    assert.equal(issues.some((i) => i.kind === 'closing-tag-indent'), true);
    assert.equal(issues.some((i) => i.kind === 'comment-indent'), true);
    assert.equal(issues.some((i) => i.kind === 'interpolation-indent'), true);

    const fixed = fixVueTemplate('Nesting.vue', source);
    assert.deepEqual(auditVueTemplate('Nesting.vue', fixed), []);
    assert.equal(fixVueTemplate('Nesting.vue', fixed), fixed);
    const expected = `<template>
    <div
        ref="workbenchRootRef"
        class="json-tool-theme-scope"
        :data-interface-style="interfaceStyle"
        :class="{ 'json-tool-theme-dark': themeMode === 'dark' }"
        :style="interfaceVariables">
        <div
            class="json-tool-root"
            :class="themeRootClass"
            :style="interfaceVariables"
            :data-keyboard-navigation="keyboardNavigation ? 'true' : undefined"
            @keydown.capture="keyboardNavigation = true">
            <!-- header comment -->
            {{ titleText }}
            <span>ok</span>
        </div>
    </div>
</template>
`;
    assert.equal(fixed, expected);
});

test('auditVueTemplate breaks cramped multiline children and preserves inline single-line and pre/textarea content', () => {
    const source = `<template>
    <div class="a"><div class="b">
            <span>one</span></div><div class="c">
            <span>two</span></div></div>
    <svg
        class="long-svg-class-name-pushing-past-160-characters-with-additional-padding"
        aria-hidden="true"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        data-extra="extra-attribute-for-width"><path d="M0 0"></path></svg>
    <mask id="m"><rect width="100%"></rect><rect
        x="1"
        y="2"
        class="long-rect-class-pushing-over-width-limit-one-hundred-sixty-characters-with-padding"
        data-extra="additional-rect-attribute-padding-for-width"
        width="100"
        height="100"
        rx="4"
        fill="black" /></mask>
    <div class="t"><el-icon><Edit /></el-icon><span>{{ title }}</span></div>
    <textarea>line1
  preserved</textarea>
    <pre>  raw
    code</pre>
</template>
`;
    const issues = auditVueTemplate('Structure.vue', source);
    assert.equal(issues.some((i) => i.kind === 'multiline-element-inline-start'), true);
    assert.equal(issues.some((i) => i.kind === 'child-on-parent-open-line'), true);
    assert.equal(issues.some((i) => i.kind === 'closing-tag-inline'), true);

    const fixed = fixVueTemplate('Structure.vue', source);
    assert.deepEqual(auditVueTemplate('Structure.vue', fixed), []);
    assert.equal(fixVueTemplate('Structure.vue', fixed), fixed);
    assert.equal(fixed.includes('    <div class="t"><el-icon><Edit></Edit></el-icon><span>{{ title }}</span></div>'), true);
    assert.equal(fixed.includes('    <textarea>line1\n  preserved</textarea>'), true);
    assert.equal(fixed.includes('    <pre>  raw\n    code</pre>'), true);
    assert.equal(fixed.includes('    <div class="a">\n        <div class="b">\n            <span>one</span>\n        </div>\n        <div class="c">\n            <span>two</span>\n        </div>\n    </div>'), true);
    assert.equal(fixed.includes('        data-extra="extra-attribute-for-width">\n        <path d="M0 0"></path>\n    </svg>'), true);
    assert.equal(fixed.includes('    <mask id="m">\n        <rect width="100%"></rect>\n        <rect\n            x="1"'), true);
    assert.equal(fixed.includes('            fill="black">\n        </rect>\n    </mask>'), true);
});
