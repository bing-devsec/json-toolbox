export interface DetectedHttpLink {
    startColumn: number;
    endColumn: number;
    rawText: string;
    url: string;
}

export const MAX_LINE_DECORATION_SCAN_LENGTH = 65536;
export const LOCAL_LINK_WINDOW_RADIUS = 4096;

const HTTP_SCHEME_HINT_RE = /https?:(?:\/\/|\\\/\\\/)/i;
const HTTP_SCHEME_START_RE = /https?:(?:\/\/|\\\/\\\/)/gi;
const CJK_OR_FULLWIDTH_STOP_RE = /[\u3000-\u303F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/;
const TRAILING_PROSE_PUNCT_RE = /[,;.:!?]$/;

const isLinkStopChar = (ch: string): boolean => {
    const code = ch.charCodeAt(0);
    if (code <= 0x20 || code === 0x7f) return true;
    if (ch === '<' || ch === '>' || ch === '"' || ch === "'" || ch === '`') return true;
    return CJK_OR_FULLWIDTH_STOP_RE.test(ch);
};

const hasUnmatchedClosingBracket = (text: string, closing: ')' | ']' | '}'): boolean => {
    const opening = closing === ')' ? '(' : closing === ']' ? '[' : '{';
    let balance = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === opening) balance++;
        else if (ch === closing) balance--;
    }
    return balance < 0;
};

const trimTrailingLinkPunctuation = (rawText: string, minLength: number): string => {
    let trimmed = rawText;
    while (trimmed.length > minLength) {
        const last = trimmed[trimmed.length - 1];
        if (TRAILING_PROSE_PUNCT_RE.test(last)) {
            trimmed = trimmed.slice(0, -1);
            continue;
        }
        if ((last === ')' || last === ']' || last === '}') && hasUnmatchedClosingBracket(trimmed, last)) {
            trimmed = trimmed.slice(0, -1);
            continue;
        }
        break;
    }
    return trimmed;
};

/** Normalizes JSON `\/` slashes and validates strictly `http:` or `https:` URLs. */
export const normalizeSafeHttpUrl = (candidate: string): string | null => {
    if (!candidate) return null;
    const normalized = candidate.replaceAll('\\/', '/');
    try {
        const parsed = new URL(normalized);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (!parsed.hostname) return null;
        return normalized;
    } catch {
        return null;
    }
};

/** Detects HTTP/HTTPS links on a single line and returns 1-based Monaco column ranges. */
export const detectHttpLinksInLine = (line: string, maxScanLength: number = MAX_LINE_DECORATION_SCAN_LENGTH): DetectedHttpLink[] => {
    if (!line || line.length > maxScanLength || !HTTP_SCHEME_HINT_RE.test(line)) return [];

    const results: DetectedHttpLink[] = [];
    const matcher = new RegExp(HTTP_SCHEME_START_RE.source, 'gi');
    let match: RegExpExecArray | null;
    let cursorFloor = 0;

    while ((match = matcher.exec(line)) !== null) {
        const start = match.index;
        if (start < cursorFloor) continue;

        const schemePrefix = match[0];
        let end = start + schemePrefix.length;
        while (end < line.length) {
            const ch = line[end];
            if (ch === '\\') {
                if (line[end + 1] === '/') {
                    end += 2;
                    continue;
                }
                break;
            }
            if (isLinkStopChar(ch)) break;
            end++;
        }

        const rawCandidate = trimTrailingLinkPunctuation(line.slice(start, end), schemePrefix.length);
        const safeUrl = normalizeSafeHttpUrl(rawCandidate);
        if (safeUrl) {
            const linkEnd = start + rawCandidate.length;
            results.push({ startColumn: start + 1, endColumn: linkEnd + 1, rawText: rawCandidate, url: safeUrl });
            cursorFloor = linkEnd;
            matcher.lastIndex = linkEnd;
        }
    }

    return results;
};

/** Finds an HTTP/HTTPS link at a 1-based column using a bounded window for arbitrary line lengths. */
export const findHttpLinkAtPosition = (line: string, column: number): DetectedHttpLink | null => {
    if (!line || column < 1) return null;
    const targetIndex = column - 1;
    const windowStart = Math.max(0, targetIndex - LOCAL_LINK_WINDOW_RADIUS);
    const windowEnd = Math.min(line.length, targetIndex + LOCAL_LINK_WINDOW_RADIUS);
    const slice = line.slice(windowStart, windowEnd);
    const links = detectHttpLinksInLine(slice, slice.length);
    for (const link of links) {
        const startColumn = link.startColumn + windowStart;
        const endColumn = link.endColumn + windowStart;
        if (column >= startColumn && column <= endColumn) {
            return { ...link, startColumn, endColumn };
        }
    }
    return null;
};

/** Re-validates the protocol and opens safe HTTP/HTTPS links in a new tab with noopener,noreferrer. */
export const openHttpLinkSafely = (url: string, win: Pick<Window, 'open'> | null | undefined = typeof window !== 'undefined' ? window : null): boolean => {
    const safeUrl = normalizeSafeHttpUrl(url);
    if (!safeUrl || typeof win?.open !== 'function') return false;
    win.open(safeUrl, '_blank', 'noopener,noreferrer');
    return true;
};
