// 当大文档由大量小片段拼接而成时，限制中间字符串节点数量。
// 仅保留一小批片段并及时扁平化合并，再继续收集下一批。
export class ChunkedStringBuilder {
    private readonly chunks: string[] = [];
    private parts: string[] = [];
    private partLength = 0;

    append(value: string): void {
        if (!value) return;
        this.parts.push(value);
        this.partLength += value.length;
        if (this.partLength >= 64 * 1024 || this.parts.length >= 1024) {
            this.flush();
        }
    }

    private flush(): void {
        if (!this.parts.length) return;
        this.chunks.push(this.parts.join(''));
        this.parts = [];
        this.partLength = 0;
    }

    toString(): string {
        this.flush();
        if (this.chunks.length === 0) return '';
        if (this.chunks.length === 1) {
            const single = this.chunks[0];
            this.chunks.length = 0;
            return single;
        }
        const output = this.chunks.join('');
        this.chunks.length = 0;
        return output;
    }
}
