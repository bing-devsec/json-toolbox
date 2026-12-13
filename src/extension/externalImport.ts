export interface ExternalJsonImport { id: string; text: string }
export type ImportApplyResult = 'pending' | 'applied' | 'already-applied' | 'occupied';

export interface ExternalImportEditorTarget {
    ready: boolean;
    hasContent: () => boolean;
    setText: (text: string) => boolean;
}

/** 响应可能在 Monaco 就绪前到达；必须仅应用一次，且只能写入未修改的编辑器。 */
export const createExternalImportGate = () => {
    const applied = new Set<string>();
    return {
        apply(request: ExternalJsonImport | null | undefined, editor: ExternalImportEditorTarget): ImportApplyResult {
            if (!request || !editor.ready) return 'pending';
            if (applied.has(request.id)) return 'already-applied';
            if (editor.hasContent()) return 'occupied';
            if (!editor.setText(request.text)) return 'pending';
            applied.add(request.id);
            return 'applied';
        },
    };
};
