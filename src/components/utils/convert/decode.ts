// ========================================
// UTF-8 Hex 字节序列解码（供 compat 解析与流式格式化复用）
// ========================================

const isUtf8SurrogateCodePoint = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;

export interface HexEscapeToken {
    value: number;
    escape: string;
}

export const decodeUTF8Bytes = (bytes: number[]): string | null => {
    let result = '';
    let i = 0;

    while (i < bytes.length) {
        const byte = bytes[i];

        if (byte <= 0x7f) {
            result += String.fromCharCode(byte);
            i++;
            continue;
        }

        let code = 0;
        let continuationCount = 0;
        let minCodePoint = 0;

        if (byte >= 0xc2 && byte <= 0xdf) {
            code = byte & 0x1f;
            continuationCount = 1;
            minCodePoint = 0x80;
        } else if (byte >= 0xe0 && byte <= 0xef) {
            code = byte & 0x0f;
            continuationCount = 2;
            minCodePoint = 0x800;
        } else if (byte >= 0xf0 && byte <= 0xf4) {
            code = byte & 0x07;
            continuationCount = 3;
            minCodePoint = 0x10000;
        } else {
            return null;
        }

        if (i + continuationCount >= bytes.length) {
            return null;
        }

        for (let offset = 1; offset <= continuationCount; offset++) {
            const continuationByte = bytes[i + offset];
            if ((continuationByte & 0xc0) !== 0x80) {
                return null;
            }
            code = (code << 6) | (continuationByte & 0x3f);
        }

        if (code < minCodePoint || code > 0x10ffff || isUtf8SurrogateCodePoint(code)) {
            return null;
        }

        if (code >= 0x10000) {
            const high = Math.floor((code - 0x10000) / 0x400) + 0xd800;
            const low = ((code - 0x10000) % 0x400) + 0xdc00;
            result += String.fromCharCode(high, low);
        } else {
            result += String.fromCharCode(code);
        }
        i += continuationCount + 1;
    }

    return result;
};

const getUtf8SequenceLength = (byte: number): number | null => {
    if (byte <= 0x7f) return 1;
    if (byte >= 0xc2 && byte <= 0xdf) return 2;
    if (byte >= 0xe0 && byte <= 0xef) return 3;
    if (byte >= 0xf0 && byte <= 0xf4) return 4;
    return null;
};

export const flushUtf8HexByteRun = (pendingBytes: HexEscapeToken[], onDecoded: (decoded: string) => void, onInvalidByte: (escapeSeq: string) => void): void => {
    if (pendingBytes.length === 0) return;
    let idx = 0;
    while (idx < pendingBytes.length) {
        const byte = pendingBytes[idx]!;
        const seqLen = getUtf8SequenceLength(byte.value);
        if (seqLen === null || idx + seqLen > pendingBytes.length) {
            onInvalidByte(byte.escape);
            idx++;
            continue;
        }
        const bytes = new Array<number>(seqLen);
        for (let k = 0; k < seqLen; k++) bytes[k] = pendingBytes[idx + k]!.value;
        const decoded = decodeUTF8Bytes(bytes);
        if (decoded !== null) {
            onDecoded(decoded);
            idx += seqLen;
            continue;
        }
        onInvalidByte(byte.escape);
        idx++;
    }
    pendingBytes.length = 0;
};
