export const MAX_JWT_TOKEN_LENGTH = 16384;

const JWT_SEGMENT_RE = /^[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]*$/;
const BEARER_PREFIX_RE = /^Bearer\s+/i;
const BEARER_ONLY_RE = /^\s*Bearer\s+$/i;

export interface JwtReplacementSpan {
    startOffset: number;
    endOffset: number;
}

export interface ParsedJwtParts {
    token: string;
    headerText: string;
    payloadText: string;
    headerObj: Record<string, unknown>;
    payloadObj: Record<string, unknown>;
    signature: string;
}

export interface JwtDecodeOptions {
    parseJson?: (text: string) => { data: unknown; escapeMap: Map<string, string> };
    nowMs?: number;
    tzOffsetMinutes?: number;
}

export interface JwtDecodeResult {
    data: Record<string, unknown>;
    escapeMap: Map<string, string>;
}

let utf8Decoder: TextDecoder | null = null;

const getUtf8Decoder = (): TextDecoder => (utf8Decoder ??= new TextDecoder('utf-8', { fatal: true }));

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    Boolean(value && typeof value === 'object' && !Array.isArray(value));

const isEscapedQuote = (text: string, index: number): boolean => {
    let backslashes = 0;
    for (let i = index - 1; i >= 0 && text.charCodeAt(i) === 92; i--) backslashes++;
    return backslashes % 2 === 1;
};

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** Normalizes optional quotes and Bearer prefix, validating 3-segment Base64URL syntax. */
export const extractJwtCandidate = (raw: string): string | null => {
    if (!raw) return null;
    let text = raw.trim();
    if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
        text = text.slice(1, -1).trim();
    }
    text = text.replace(BEARER_PREFIX_RE, '').trim();
    if (text.length < 10 || text.length > MAX_JWT_TOKEN_LENGTH) return null;
    return JWT_SEGMENT_RE.test(text) ? text : null;
};

/** Decodes one Base64URL segment as strict UTF-8 text. */
export const decodeBase64UrlUtf8 = (segment: string): string | null => {
    if (!segment) return null;
    const mod = segment.length % 4;
    if (mod === 1) return null;
    const base64 = segment.replaceAll('-', '+').replaceAll('_', '/') + (mod === 0 ? '' : '='.repeat(4 - mod));
    try {
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return getUtf8Decoder().decode(bytes);
    } catch {
        return null;
    }
};

/** Parses and validates JWT header/payload JSON objects (requires alg or typ string in header). */
export const parseJwtParts = (raw: string): ParsedJwtParts | null => {
    const token = extractJwtCandidate(raw);
    if (!token) return null;

    const firstDot = token.indexOf('.');
    const secondDot = token.indexOf('.', firstDot + 1);
    if (firstDot <= 0 || secondDot <= firstDot + 1) return null;

    const headerSeg = token.slice(0, firstDot);
    const payloadSeg = token.slice(firstDot + 1, secondDot);
    const signature = token.slice(secondDot + 1);

    const headerText = decodeBase64UrlUtf8(headerSeg);
    const payloadText = decodeBase64UrlUtf8(payloadSeg);
    if (!headerText || !payloadText) return null;

    try {
        const headerObj = JSON.parse(headerText);
        const payloadObj = JSON.parse(payloadText);
        if (!isPlainObject(headerObj) || !isPlainObject(payloadObj)) return null;
        if (typeof headerObj.alg !== 'string' && typeof headerObj.typ !== 'string') return null;
        return { token, headerText, payloadText, headerObj, payloadObj, signature };
    } catch {
        return null;
    }
};

/** Returns true when raw text resolves to a syntactically valid JWT structure. */
export const isJwtToken = (raw: string): boolean => Boolean(parseJwtParts(raw));

/** Expands a JWT selection span to include enclosing quotes (and optional Bearer prefix) for object replacement. */
export const resolveJwtReplacementSpan = (fullText: string, startOffset: number, endOffset: number): JwtReplacementSpan => {
    if (startOffset > 0 && endOffset < fullText.length) {
        const leftQuote = fullText[startOffset - 1];
        const rightQuote = fullText[endOffset];
        if ((leftQuote === '"' || leftQuote === "'") && rightQuote === leftQuote && !isEscapedQuote(fullText, startOffset - 1) && !isEscapedQuote(fullText, endOffset)) {
            return { startOffset: startOffset - 1, endOffset: endOffset + 1 };
        }
    }
    if (endOffset < fullText.length) {
        const rightQuote = fullText[endOffset];
        if ((rightQuote === '"' || rightQuote === "'") && !isEscapedQuote(fullText, endOffset)) {
            const searchStart = Math.max(0, startOffset - 32);
            for (let i = startOffset - 1; i >= searchStart; i--) {
                if (fullText[i] === rightQuote && !isEscapedQuote(fullText, i)) {
                    if (BEARER_ONLY_RE.test(fullText.slice(i + 1, startOffset))) {
                        return { startOffset: i, endOffset: endOffset + 1 };
                    }
                    break;
                }
            }
        }
    }
    return { startOffset, endOffset };
};

/** Formats Unix epoch seconds into local wall-clock time with explicit UTC offset. */
export const formatLocalJwtTimestamp = (unixSeconds: number, tzOffsetMinutes?: number): string => {
    const offset = tzOffsetMinutes ?? -new Date(unixSeconds * 1000).getTimezoneOffset();
    const localDate = new Date(unixSeconds * 1000 + offset * 60_000);
    const datePart = `${localDate.getUTCFullYear()}-${pad2(localDate.getUTCMonth() + 1)}-${pad2(localDate.getUTCDate())}`;
    const timePart = `${pad2(localDate.getUTCHours())}:${pad2(localDate.getUTCMinutes())}:${pad2(localDate.getUTCSeconds())}`;
    const sign = offset >= 0 ? '+' : '-';
    const absOffset = Math.abs(offset);
    const offsetPart = `UTC${sign}${pad2(Math.floor(absOffset / 60))}:${pad2(absOffset % 60)}`;
    return `${datePart} ${timePart} (${offsetPart})`;
};

/** Decodes a JWT into structured { header, payload, signature, meta? } preserving numeric lexemes. */
export const buildJwtDecodeResult = (raw: string, options: JwtDecodeOptions = {}): JwtDecodeResult | null => {
    const parts = parseJwtParts(raw);
    if (!parts) return null;

    let header: unknown = parts.headerObj;
    let payload: unknown = parts.payloadObj;
    let escapeMap = new Map<string, string>();

    if (options.parseJson) {
        try {
            const combined = options.parseJson(`{"header":${parts.headerText},"payload":${parts.payloadText}}`);
            if (isPlainObject(combined.data) && isPlainObject(combined.data.header) && isPlainObject(combined.data.payload)) {
                header = combined.data.header;
                payload = combined.data.payload;
                escapeMap = combined.escapeMap;
            }
        } catch {
            // Fall back to standard JSON.parse objects if precision parser rejects an edge token.
        }
    }

    const result: Record<string, unknown> = {
        header,
        payload,
        signature: parts.signature,
    };

    const meta: Record<string, unknown> = {};
    const { iat, nbf, exp } = parts.payloadObj;
    if (typeof iat === 'number' && Number.isFinite(iat)) {
        meta.issuedAt = formatLocalJwtTimestamp(iat, options.tzOffsetMinutes);
    }
    if (typeof nbf === 'number' && Number.isFinite(nbf)) {
        meta.notBefore = formatLocalJwtTimestamp(nbf, options.tzOffsetMinutes);
    }
    if (typeof exp === 'number' && Number.isFinite(exp)) {
        meta.expiresAt = formatLocalJwtTimestamp(exp, options.tzOffsetMinutes);
        meta.expired = exp * 1000 <= (options.nowMs ?? Date.now());
    }
    if (Object.keys(meta).length > 0) {
        result.meta = meta;
    }

    return { data: result, escapeMap };
};
