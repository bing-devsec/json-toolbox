import { build } from 'esbuild';

export async function importTsModule(entryPoint, options = {}) {
    const plugins = [...(options.plugins ?? [])];
    if (options.mockMonacoRuntime) {
        plugins.push({
            name: 'mock-monaco-runtime',
            setup(buildContext) {
                buildContext.onResolve({ filter: /utils\/monaco\/monacoRuntime$/ }, () => ({
                    path: 'mock-monaco-runtime',
                    namespace: 'mock-monaco',
                }));
                buildContext.onLoad({ filter: /.*/, namespace: 'mock-monaco' }, () => ({
                    contents: 'export const monacoApi = { editor: { EditorOption: { guides: "guides" } } };',
                }));
            },
        });
    }
    const result = await build({
        entryPoints: [entryPoint],
        bundle: true,
        write: false,
        platform: options.platform ?? 'node',
        format: 'esm',
        external: options.external,
        plugins,
    });
    const code = result.outputFiles[0].text;
    return await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

export async function importInlineTsModule(contents, options = {}) {
    const result = await build({
        stdin: {
            contents,
            resolveDir: options.resolveDir ?? process.cwd(),
            loader: 'ts',
        },
        bundle: true,
        write: false,
        platform: options.platform ?? 'node',
        format: 'esm',
        external: options.external,
        plugins: options.plugins,
    });
    const code = result.outputFiles[0].text;
    return await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}
