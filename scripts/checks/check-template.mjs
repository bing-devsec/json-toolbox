import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse as parseSfc } from '@vue/compiler-sfc';

const ROOT = process.cwd();
const SCAN_TARGETS = ['src'];
const SKIP_DIRS = new Set(['node_modules', '.nuxt', '.output', 'dist']);

export const VOID_HTML_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

export const MAX_SINGLE_LINE_WIDTH = 160;
export const INDENT_STEP = 4;

const VOID_CLOSING_TAG_RE = /<\/(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\s*>/gi;
const WHITESPACE_SENSITIVE_TAGS = new Set(['pre', 'textarea']);

function walkVueFiles(out = []) {
    const visitDir = (relDir) => {
        const absDir = path.join(ROOT, relDir);
        for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (SKIP_DIRS.has(entry.name)) continue;
                visitDir(path.join(relDir, entry.name));
            } else if (entry.name.endsWith('.vue')) {
                out.push(path.join(relDir, entry.name).split(path.sep).join('/'));
            }
        }
    };
    for (const target of SCAN_TARGETS) {
        const abs = path.join(ROOT, target);
        if (!fs.existsSync(abs)) continue;
        const stat = fs.statSync(abs);
        if (stat.isFile()) out.push(target);
        else if (stat.isDirectory()) visitDir(target);
    }
    return out.sort();
}

function getLineStartOffset(source, offset) {
    return source.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
}

function getLineIndentAt(source, offset) {
    const lineStart = getLineStartOffset(source, offset);
    let end = lineStart;
    while (end < source.length && (source[end] === ' ' || source[end] === '\t')) end++;
    return source.slice(lineStart, end);
}

function getTextBeforeOnLine(source, offset) {
    return source.slice(getLineStartOffset(source, offset), offset);
}

function getClosingTagStartOffset(node) {
    const idx = node.loc.source.lastIndexOf('</');
    return idx >= 0 ? node.loc.start.offset + idx : -1;
}

function getOpenEndLine(node, openEndRel) {
    return node.loc.start.line + node.loc.source.slice(0, openEndRel).split('\n').length - 1;
}

function hasElementFirstChild(node, source, openEndOffset) {
    for (const child of node.children ?? []) {
        if (child.type === 2 && !child.content.trim()) continue;
        return child.type === 1 && source.slice(openEndOffset, child.loc.start.offset).trim() === '';
    }
    return false;
}

function getLineOffsets(source) {
    const offsets = [0];
    for (let i = 0; i < source.length; i++) {
        if (source[i] === '\n') offsets.push(i + 1);
    }
    return offsets;
}

function shouldWrapOpenTag(node, propStrings, baseIndent, isVoid, isEmptyNonVoid) {
    if (propStrings.length === 0) return false;
    if (propStrings.some((s) => s.includes('\n'))) return true;
    if (propStrings.length < 2) return false;
    const suffix = isVoid ? ' />' : isEmptyNonVoid ? `></${node.tag}>` : '>';
    const singleLine = `<${node.tag} ${propStrings.join(' ')}${suffix}`;
    return baseIndent.length + singleLine.length > MAX_SINGLE_LINE_WIDTH;
}

function getOpenTagSpan(node) {
    const raw = node.loc.source;
    const props = node.props ?? [];
    const afterLastProp = props.length > 0
        ? props[props.length - 1].loc.end.offset - node.loc.start.offset
        : node.tag.length + 1;
    const gtRelIdx = raw.indexOf('>', afterLastProp);
    const openEndRel = gtRelIdx >= 0 ? gtRelIdx + 1 : raw.length;
    const openTag = raw.slice(0, openEndRel);
    return { gtRelIdx, openEndRel, openTag };
}

function reindentMultilineProp(propSource, propStartOffset, fullSource, targetIndent) {
    if (!propSource.includes('\n')) return propSource;
    const oldIndentLen = getLineIndentAt(fullSource, propStartOffset).length;
    const lines = propSource.split('\n');
    return lines.map((line, index) => {
        if (index === 0) return line;
        if (!line.trim()) return '';
        const match = line.match(/^[ \t]*/);
        const leadingLen = match ? match[0].length : 0;
        const relativeExtra = Math.max(0, leadingLen - oldIndentLen);
        return targetIndent + ' '.repeat(relativeExtra) + line.slice(leadingLen);
    }).join('\n');
}

export function auditVueTemplate(file, source) {
    const { descriptor } = parseSfc(source, { filename: file });
    const tpl = descriptor.template;
    if (!tpl?.ast) return [];

    const issues = [];
    const tplContentWithoutComments = tpl.content.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
    for (const match of tplContentWithoutComments.matchAll(VOID_CLOSING_TAG_RE)) {
        const absOffset = tpl.loc.start.offset + (match.index ?? 0);
        const line = source.slice(0, absOffset).split('\n').length;
        issues.push({ file, line, tag: match[1].toLowerCase(), kind: 'void-closing-tag' });
    }

    const walkChildren = (children, depth, inWhitespaceSensitive, parentCtx) => {
        let prevMeaningful = null;
        for (const child of children ?? []) {
            if (child.type === 2 && !child.content.trim()) continue;
            walk(child, depth, inWhitespaceSensitive, parentCtx, prevMeaningful);
            prevMeaningful = child;
        }
    };

    const walk = (node, depth, inWhitespaceSensitive, parentCtx, prevSibling) => {
        if (!node) return;
        const expectedIndent = ' '.repeat(depth * INDENT_STEP);

        if (node.type === 1) {
            const isVoid = VOID_HTML_TAGS.has(node.tag);
            const props = node.props ?? [];
            const { openEndRel, openTag } = getOpenTagSpan(node);
            const beforeOpen = getTextBeforeOnLine(source, node.loc.start.offset);
            const startsOnOwnLine = beforeOpen.trim() === '';
            const openEndOffset = node.loc.start.offset + openEndRel;
            const openEndLine = getOpenEndLine(node, openEndRel);
            const closeLine = node.loc.end.line;
            const isMultilineElement = closeLine > node.loc.start.line;
            const isEmptyNonVoid = !isVoid && !node.isSelfClosing && node.children.length === 0;
            const isWhitespaceSensitiveTag = WHITESPACE_SENSITIVE_TAGS.has(node.tag);
            const needsBlockChildren = !isVoid
                && !node.isSelfClosing
                && !isEmptyNonVoid
                && !isWhitespaceSensitiveTag
                && (closeLine > openEndLine || (openTag.includes('\n') && hasElementFirstChild(node, source, openEndOffset)));

            if (isMultilineElement && !startsOnOwnLine) {
                issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'multiline-element-inline-start' });
            } else if (parentCtx
                && parentCtx.needsBlockChildren
                && node.loc.start.line === parentCtx.openEndLine
                && source.slice(parentCtx.openEndOffset, node.loc.start.offset).trim() === '') {
                issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'child-on-parent-open-line' });
            } else if (prevSibling
                && prevSibling.type === 1
                && prevSibling.loc.end.line > prevSibling.loc.start.line
                && node.loc.start.line === prevSibling.loc.end.line
                && source.slice(prevSibling.loc.end.offset, node.loc.start.offset).trim() === '') {
                issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'sibling-after-multiline-close' });
            }

            if (startsOnOwnLine && beforeOpen !== expectedIndent) {
                issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'element-indent' });
            }

            if (!isVoid && node.isSelfClosing) {
                issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'self-closing' });
            } else if (isEmptyNonVoid) {
                const afterGt = node.loc.source.slice(openEndRel);
                if (openTag.includes('\n')) {
                    const expectedCloseBase = startsOnOwnLine ? expectedIndent : getLineIndentAt(source, node.loc.start.offset);
                    if (afterGt !== `\n${expectedCloseBase}</${node.tag}>`) {
                        issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'empty-multiline-not-aligned' });
                    }
                } else if (afterGt !== `</${node.tag}>`) {
                    issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'empty-not-compact' });
                }
            }

            const effectiveIndent = startsOnOwnLine ? expectedIndent : getLineIndentAt(source, node.loc.start.offset);
            const propStrings = props.map((prop) => prop.loc.source);
            const wantWrap = shouldWrapOpenTag(node, propStrings, effectiveIndent, isVoid, isEmptyNonVoid);

            if (!openTag.includes('\n')) {
                if (wantWrap) {
                    issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'single-line-too-long' });
                }
            } else if (props.length >= 1) {
                if (!wantWrap) {
                    issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'unnecessary-multiline-open' });
                }
                if (props[0].loc.start.line === node.loc.start.line) {
                    issues.push({ file, line: node.loc.start.line, tag: node.tag, kind: 'first-attr-not-wrapped' });
                }
                for (let i = 1; i < props.length; i++) {
                    if (props[i].loc.start.line === props[i - 1].loc.end.line) {
                        issues.push({ file, line: props[i].loc.start.line, tag: node.tag, kind: 'multiple-attrs-per-line' });
                        break;
                    }
                }
                const closeOpenLine = openEndLine;
                if (closeOpenLine > props[props.length - 1].loc.end.line) {
                    issues.push({ file, line: closeOpenLine, tag: node.tag, kind: 'closing-bracket-new-line' });
                }
                if (startsOnOwnLine) {
                    const expectedAttrIndent = `${expectedIndent}    `;
                    for (const prop of props) {
                        if (prop.loc.start.line > node.loc.start.line) {
                            const beforeProp = getTextBeforeOnLine(source, prop.loc.start.offset);
                            if (beforeProp.trim() === '' && beforeProp !== expectedAttrIndent) {
                                issues.push({ file, line: prop.loc.start.line, tag: node.tag, kind: 'attr-indent' });
                                break;
                            }
                        }
                    }
                }
            }

            if (!isVoid && !node.isSelfClosing && !isEmptyNonVoid && !isWhitespaceSensitiveTag) {
                const closeStart = getClosingTagStartOffset(node);
                if (closeStart >= 0) {
                    const beforeClose = getTextBeforeOnLine(source, closeStart);
                    const closeOnOwnLine = beforeClose.trim() === '';
                    if (needsBlockChildren && !closeOnOwnLine) {
                        issues.push({ file, line: closeLine, tag: node.tag, kind: 'closing-tag-inline' });
                    } else if (closeLine > openEndLine && closeOnOwnLine && beforeClose !== expectedIndent) {
                        issues.push({ file, line: closeLine, tag: node.tag, kind: 'closing-tag-indent' });
                    }
                }
            }

            if (!isWhitespaceSensitiveTag) {
                walkChildren(node.children, depth + 1, inWhitespaceSensitive, {
                    openEndLine,
                    openEndOffset,
                    needsBlockChildren,
                });
            }
            return;
        }

        if (node.type === 3) {
            const beforeComment = getTextBeforeOnLine(source, node.loc.start.offset);
            if (beforeComment.trim() === '' && beforeComment !== expectedIndent) {
                issues.push({ file, line: node.loc.start.line, tag: 'comment', kind: 'comment-indent' });
            }
            return;
        }

        if (node.type === 5 && !inWhitespaceSensitive) {
            const beforeInterp = getTextBeforeOnLine(source, node.loc.start.offset);
            if (beforeInterp.trim() === '' && beforeInterp !== expectedIndent) {
                issues.push({ file, line: node.loc.start.line, tag: 'interpolation', kind: 'interpolation-indent' });
            }
            return;
        }

        if (Array.isArray(node.children)) {
            walkChildren(node.children, depth, inWhitespaceSensitive, parentCtx);
        }
    };

    walkChildren(tpl.ast.children, 1, false, null);
    return issues;
}

function buildElementReplacement(node, source, baseIndentOverride = null) {
    const isVoid = VOID_HTML_TAGS.has(node.tag);
    const props = node.props ?? [];
    const { openEndRel } = getOpenTagSpan(node);
    const isEmptyNonVoid = !isVoid && (node.isSelfClosing || node.children.length === 0);

    const replaceStart = node.loc.start.offset;
    const replaceEnd = isEmptyNonVoid ? node.loc.end.offset : node.loc.start.offset + openEndRel;
    const originalSlice = source.slice(replaceStart, replaceEnd);

    const baseIndent = baseIndentOverride ?? getLineIndentAt(source, replaceStart);
    const attrIndent = baseIndent + '    ';
    const propStrings = props.map((prop) =>
        reindentMultilineProp(prop.loc.source, prop.loc.start.offset, source, attrIndent));

    const suffix = isVoid ? ' />' : isEmptyNonVoid ? `></${node.tag}>` : '>';
    const singleLineCandidate = propStrings.length === 0
        ? `<${node.tag}${isVoid ? ' />' : isEmptyNonVoid ? `></${node.tag}>` : '>'}`
        : `<${node.tag} ${propStrings.join(' ')}${suffix}`;

    const shouldWrap = shouldWrapOpenTag(node, propStrings, baseIndent, isVoid, isEmptyNonVoid);

    const formatted = shouldWrap
        ? `<${node.tag}\n${propStrings.map((s) => `${attrIndent}${s}`).join('\n')}${isVoid ? ' />' : isEmptyNonVoid ? `>\n${baseIndent}</${node.tag}>` : '>'}`
        : singleLineCandidate;

    if (formatted === originalSlice) return null;
    return { start: replaceStart, end: replaceEnd, text: formatted };
}

function applyPatchesDescending(source, patches, { skipOverlapping = false } = {}) {
    if (patches.length === 0) return source;
    patches.sort((a, b) => b.start - a.start);
    let next = source;
    let lastStart = Infinity;
    for (const patch of patches) {
        if (patch.end > lastStart) {
            if (skipOverlapping) continue;
            throw new Error(`[check-template] Overlapping patch at ${patch.start}-${patch.end}`);
        }
        next = next.slice(0, patch.start) + patch.text + next.slice(patch.end);
        lastStart = patch.start;
    }
    return next;
}

function makeBreakPatch(source, targetOffset, targetIndent) {
    let wsStart = targetOffset;
    while (wsStart > 0 && (source[wsStart - 1] === ' ' || source[wsStart - 1] === '\t')) wsStart--;
    return { start: wsStart, end: targetOffset, text: `\n${targetIndent}` };
}

export function fixVueTemplate(file, source) {
    let current = source;
    for (let pass = 0; pass < 8; pass++) {
        const beforePass = current;

        // Sub-phase 1: break cramped inline lines before element / closing-tag formatting.
        {
            const { descriptor } = parseSfc(current, { filename: file });
            const tpl = descriptor.template;
            if (!tpl?.ast) break;

            const breakMap = new Map();
            const walkChildren = (children, depth, parentCtx) => {
                let prevMeaningful = null;
                for (const child of children ?? []) {
                    if (child.type === 2 && !child.content.trim()) continue;
                    walk(child, depth, parentCtx, prevMeaningful);
                    prevMeaningful = child;
                }
            };
            const walk = (node, depth, parentCtx, prevSibling) => {
                if (!node) return;
                if (node.type === 1) {
                    const isVoid = VOID_HTML_TAGS.has(node.tag);
                    const { openEndRel, openTag } = getOpenTagSpan(node);
                    const beforeOpen = getTextBeforeOnLine(current, node.loc.start.offset);
                    const startsOnOwnLine = beforeOpen.trim() === '';
                    const openEndOffset = node.loc.start.offset + openEndRel;
                    const openEndLine = getOpenEndLine(node, openEndRel);
                    const closeLine = node.loc.end.line;
                    const isMultilineElement = closeLine > node.loc.start.line;
                    const isEmptyNonVoid = !isVoid && !node.isSelfClosing && node.children.length === 0;
                    const isWhitespaceSensitiveTag = WHITESPACE_SENSITIVE_TAGS.has(node.tag);
                    const needsBlockChildren = !isVoid
                        && !node.isSelfClosing
                        && !isEmptyNonVoid
                        && !isWhitespaceSensitiveTag
                        && (closeLine > openEndLine || (openTag.includes('\n') && hasElementFirstChild(node, current, openEndOffset)));
                    const expectedIndent = ' '.repeat(depth * INDENT_STEP);

                    const needsBreakOpen = (isMultilineElement && !startsOnOwnLine)
                        || (parentCtx
                            && parentCtx.needsBlockChildren
                            && node.loc.start.line === parentCtx.openEndLine
                            && current.slice(parentCtx.openEndOffset, node.loc.start.offset).trim() === '')
                        || (prevSibling
                            && prevSibling.type === 1
                            && prevSibling.loc.end.line > prevSibling.loc.start.line
                            && node.loc.start.line === prevSibling.loc.end.line
                            && current.slice(prevSibling.loc.end.offset, node.loc.start.offset).trim() === '');

                    if (needsBreakOpen && !breakMap.has(node.loc.start.offset)) {
                        breakMap.set(node.loc.start.offset, makeBreakPatch(current, node.loc.start.offset, expectedIndent));
                    }

                    if (needsBlockChildren) {
                        const closeStart = getClosingTagStartOffset(node);
                        if (closeStart >= 0 && getTextBeforeOnLine(current, closeStart).trim() !== '' && !breakMap.has(closeStart)) {
                            breakMap.set(closeStart, makeBreakPatch(current, closeStart, expectedIndent));
                        }
                    }

                    if (!isWhitespaceSensitiveTag) {
                        walkChildren(node.children, depth + 1, {
                            openEndLine,
                            openEndOffset,
                            needsBlockChildren,
                        });
                    }
                    return;
                }
                if (Array.isArray(node.children)) walkChildren(node.children, depth, parentCtx);
            };
            walkChildren(tpl.ast.children, 1, null);
            if (breakMap.size > 0) {
                current = applyPatchesDescending(current, [...breakMap.values()], { skipOverlapping: true });
            }
        }

        // Sub-phase 2: remove forbidden void closing tags and format element open / empty-close tags.
        {
            const { descriptor } = parseSfc(current, { filename: file });
            const tpl = descriptor.template;
            if (!tpl?.ast) break;

            const patches = [];
            const tplContentWithoutComments = tpl.content.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
            for (const match of tplContentWithoutComments.matchAll(VOID_CLOSING_TAG_RE)) {
                const absStart = tpl.loc.start.offset + (match.index ?? 0);
                const absEnd = absStart + match[0].length;
                patches.push({ start: absStart, end: absEnd, text: '' });
            }

            const walk = (node, depth) => {
                if (!node) return;
                if (node.type === 1) {
                    const startsOnOwnLine = getTextBeforeOnLine(current, node.loc.start.offset).trim() === '';
                    const baseIndent = startsOnOwnLine
                        ? ' '.repeat(depth * INDENT_STEP)
                        : getLineIndentAt(current, node.loc.start.offset);
                    const patch = buildElementReplacement(node, current, baseIndent);
                    if (patch) patches.push(patch);
                    for (const child of node.children ?? []) walk(child, depth + 1);
                    return;
                }
                if (Array.isArray(node.children)) {
                    for (const child of node.children) walk(child, depth);
                }
            };
            for (const child of tpl.ast.children ?? []) walk(child, 1);
            if (patches.length > 0) {
                current = applyPatchesDescending(current, patches);
            }
        }

        // Sub-phase 3: normalize line leading indentation across nested elements, comments, interpolations, and text.
        {
            const { descriptor } = parseSfc(current, { filename: file });
            const tpl = descriptor.template;
            if (!tpl?.ast) break;

            const lineIndentUpdates = new Map();
            const setLineIndent = (lineNo, targetIndent) => {
                if (!lineIndentUpdates.has(lineNo)) lineIndentUpdates.set(lineNo, targetIndent);
            };
            const shiftMultilineBlock = (node, depth, startsOnOwnLine) => {
                const lines = node.loc.source.split('\n');
                const oldLen = getLineIndentAt(current, node.loc.start.offset).length;
                const targetLen = depth * INDENT_STEP;
                if (startsOnOwnLine) {
                    setLineIndent(node.loc.start.line, ' '.repeat(targetLen));
                }
                if (oldLen !== targetLen && lines.length > 1) {
                    for (let i = 1; i < lines.length; i++) {
                        if (!lines[i].trim()) continue;
                        const match = lines[i].match(/^[ \t]*/);
                        const curLen = match ? match[0].length : 0;
                        const extra = Math.max(0, curLen - oldLen);
                        setLineIndent(node.loc.start.line + i, ' '.repeat(targetLen + extra));
                    }
                }
            };

            const walk = (node, depth, inWhitespaceSensitive, parentOpenEndLine, parentCloseLine) => {
                if (!node) return;
                const expectedIndent = ' '.repeat(depth * INDENT_STEP);

                if (node.type === 1) {
                    const isVoid = VOID_HTML_TAGS.has(node.tag);
                    const { openEndRel } = getOpenTagSpan(node);
                    const openEndLine = getOpenEndLine(node, openEndRel);
                    const closeLine = node.loc.end.line;
                    const isEmptyNonVoid = !isVoid && !node.isSelfClosing && node.children.length === 0;

                    const isWhitespaceSensitiveTag = WHITESPACE_SENSITIVE_TAGS.has(node.tag);
                    if (getTextBeforeOnLine(current, node.loc.start.offset).trim() === '') {
                        setLineIndent(node.loc.start.line, expectedIndent);
                    }
                    if (!isVoid && !node.isSelfClosing && !isEmptyNonVoid && !isWhitespaceSensitiveTag && closeLine > openEndLine) {
                        const closeStart = getClosingTagStartOffset(node);
                        if (closeStart >= 0 && getTextBeforeOnLine(current, closeStart).trim() === '') {
                            setLineIndent(closeLine, expectedIndent);
                        }
                    }

                    if (!isWhitespaceSensitiveTag) {
                        for (const child of node.children ?? []) {
                            walk(child, depth + 1, inWhitespaceSensitive, openEndLine, closeLine);
                        }
                    }
                    return;
                }

                if (node.type === 3) {
                    const startsOnOwnLine = getTextBeforeOnLine(current, node.loc.start.offset).trim() === '';
                    shiftMultilineBlock(node, depth, startsOnOwnLine);
                    return;
                }

                if (node.type === 5 && !inWhitespaceSensitive) {
                    const startsOnOwnLine = getTextBeforeOnLine(current, node.loc.start.offset).trim() === '';
                    shiftMultilineBlock(node, depth, startsOnOwnLine);
                    return;
                }

                if (node.type === 2 && !inWhitespaceSensitive) {
                    if (!node.content.trim()) return;
                    const startsOnOwnLine = getTextBeforeOnLine(current, node.loc.start.offset).trim() === '';
                    const lines = node.loc.source.split('\n');
                    for (let i = 0; i < lines.length; i++) {
                        if (!lines[i].trim()) continue;
                        if (i === 0 && !startsOnOwnLine) continue;
                        const lineNo = node.loc.start.line + i;
                        if (lineNo === parentOpenEndLine || lineNo === parentCloseLine) continue;
                        setLineIndent(lineNo, expectedIndent);
                    }
                    return;
                }

                if (Array.isArray(node.children)) {
                    for (const child of node.children) {
                        walk(child, depth, inWhitespaceSensitive, parentOpenEndLine, parentCloseLine);
                    }
                }
            };

            for (const child of tpl.ast.children ?? []) walk(child, 1, false, -1, -1);

            if (lineIndentUpdates.size > 0) {
                const lineOffsets = getLineOffsets(current);
                const indentPatches = [];
                for (const [lineNo, targetIndent] of lineIndentUpdates.entries()) {
                    const lineStart = lineOffsets[lineNo - 1];
                    if (lineStart === undefined) continue;
                    let wsEnd = lineStart;
                    while (wsEnd < current.length && (current[wsEnd] === ' ' || current[wsEnd] === '\t')) wsEnd++;
                    const existingIndent = current.slice(lineStart, wsEnd);
                    if (existingIndent !== targetIndent) {
                        indentPatches.push({ start: lineStart, end: wsEnd, text: targetIndent });
                    }
                }
                if (indentPatches.length > 0) {
                    current = applyPatchesDescending(current, indentPatches);
                }
            }
        }

        if (current === beforePass || auditVueTemplate(file, current).length === 0) break;
    }
    return current;
}

function main() {
    const fix = process.argv.includes('--fix');
    const files = walkVueFiles();
    const allIssues = [];
    let fixedCount = 0;

    for (const file of files) {
        const abs = path.join(ROOT, file);
        const source = fs.readFileSync(abs, 'utf8');
        if (fix) {
            const updated = fixVueTemplate(file, source);
            if (updated !== source) {
                fs.writeFileSync(abs, updated, 'utf8');
                fixedCount++;
            }
            allIssues.push(...auditVueTemplate(file, updated));
        } else {
            allIssues.push(...auditVueTemplate(file, source));
        }
    }

    if (allIssues.length > 0) {
        console.error(`[check-template] Found ${allIssues.length} violation(s):`);
        for (const item of allIssues) {
            console.error(`  - ${item.file}:${item.line} <${item.tag}> (${item.kind})`);
        }
        process.exit(1);
    }

    const suffix = fix ? `, ${fixedCount} file(s) updated` : '';
    console.log(`[check-template] OK (${files.length} files checked${suffix}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main();
}
