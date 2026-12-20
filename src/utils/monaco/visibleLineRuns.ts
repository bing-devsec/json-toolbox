/** 将可见视图行分组为连续的 model 行区间，避免逐一访问每个折叠区域。 */
export const getVisibleLineRuns = (start: number, end: number, modelLineAt: (viewLine: number) => number) => {
    const runs: { start: number; end: number }[] = [];
    for (let viewLine = start; viewLine <= end; viewLine++) {
        const modelLine = modelLineAt(viewLine);
        const previous = runs[runs.length - 1];
        if (previous && modelLine <= previous.end + 1) previous.end = modelLine;
        else runs.push({ start: modelLine, end: modelLine });
    }
    return runs;
};
