export interface LatestOperationGuard {
    begin: (isAlive?: () => boolean) => () => boolean;
    cancel: () => void;
    getSequence: () => number;
}

/**
 * 异步操作“最新请求优先”并发守卫：
 * 每次调用 begin() 自增序号并返回有效性检查函数，旧请求在 await 返回后自动失效。
 */
export const createLatestOperationGuard = (): LatestOperationGuard => {
    let sequence = 0;

    return {
        begin(isAlive?: () => boolean) {
            const token = ++sequence;
            return () => sequence === token && (isAlive ? isAlive() : true);
        },
        cancel() {
            sequence++;
        },
        getSequence() {
            return sequence;
        },
    };
};
