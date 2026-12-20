/** 源码偏移量为 UTF-16 编辑器偏移量；编辑操作绝不重新解释数字字面量。 */
export interface RepairEdit {
    start: number;
    end: number;
    text: string;
    reason: string;
    risk: 'syntax' | 'inferred';
}

export interface RepairLimits {
    maxDepth: number;
    maxEdits: number;
    maxInferredEdits: number;
    maxWork: number;
    maxDurationMs: number;
    maxLookahead: number;
}

export interface ContextRepairResult {
    rootEnd?: number;
    /** 已检查完整的扩展结构；允许执行兼容性转换。 */
    legacyCompatible?: boolean;
    status: 'repaired' | 'unchanged' | 'unsupported' | 'unsafe' | 'limit';
    text?: string;
    edits: RepairEdit[];
    reason?: string;
    work?: number;
}

export interface RepairStringContext {
    consumeBudget?: (cost: number) => boolean;
    role: 'key' | 'value';
    container: 'object' | 'array' | 'root';
    depth: number;
    expectedClosers: string[];
    maxLookahead: number;
    maxDepth: number;
    maxEdits: number;
}

export interface RepairStringScan {
    end: number;
    edits: RepairEdit[];
    closed: boolean;
    ambiguous?: boolean;
}
