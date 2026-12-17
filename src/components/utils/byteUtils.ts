// 字节大小、文件大小格式化、内容哈希工具
// 单遍扫描统计 UTF-8 字节长度，避免对大文本创建临时 Uint8Array 峰值内存
export const calculateByteSize = (content: string): number => {
    let bytes = 0;
    for (let i = 0; i < content.length; i++) {
        const code = content.charCodeAt(i);
        if (code <= 0x7f) {
            bytes += 1;
        } else if (code <= 0x7ff) {
            bytes += 2;
        } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < content.length) {
            const next = content.charCodeAt(i + 1);
            if (next >= 0xdc00 && next <= 0xdfff) {
                bytes += 4;
                i++;
            } else {
                bytes += 3;
            }
        } else {
            bytes += 3;
        }
    }
    return bytes;
};

export const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) {
        const kb = bytes / 1024;
        // 如果是整数，不显示小数；否则保留两位小数
        return kb % 1 === 0 ? `${kb} KB` : `${kb.toFixed(2)} KB`;
    }
    const mb = bytes / (1024 * 1024);
    // 如果是整数，不显示小数；否则保留两位小数
    return mb % 1 === 0 ? `${mb} MB` : `${mb.toFixed(2)} MB`;
};

/** 将存储总占用格式化为无小数的整数体积标签（用于高水位提示等粗粒度展示）。 */
export const formatWholeStorageSize = (bytes: number): string => {
    if (bytes <= 0) return '0 B';
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    if (bytes < 1024 * 1024 * 1024) {
        const mb = Math.round(bytes / (1024 * 1024));
        return mb >= 1024 ? '1 GB' : `${mb} MB`;
    }
    return `${Math.round(bytes / (1024 * 1024 * 1024))} GB`;
};

export const calculateHash = async (content: string): Promise<string> => {
    const encoder = new TextEncoder();
    const data = encoder.encode(content);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
    return hashHex;
};
