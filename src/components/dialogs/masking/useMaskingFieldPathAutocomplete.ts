import { nextTick, watch, type Ref } from 'vue';

import { JSON_MAX_FILE_SIZE } from '../../../utils/jsonComplexity';
import { MAX_UNION_BRANCHES, type MaskingRule } from '../../../utils/masking/maskingEngine';
import { startAutocompleteSchemaTask, type MaskingAuxTask } from '../../../utils/masking/maskingWorkerClient';
import { parseJsonForAutocomplete, resolvePathSuggestions, type PathSuggestion } from '../../../utils/masking/pathAutocomplete';

import { composeSelectedFieldPath } from './dataMaskingDialogHelpers';

export const AUTOCOMPLETE_MAX_SOURCE_CHARS = 10 * 1024 * 1024;
export const AUTOCOMPLETE_HARD_MAX_SOURCE_CHARS = JSON_MAX_FILE_SIZE;

interface AutocompleteInstanceLike {
    $el?: HTMLElement | null;
    suggestions?: PathSuggestion[];
    activated?: boolean;
    loading?: boolean;
    highlightedIndex?: number;
}

export function useMaskingFieldPathAutocomplete(jsonData: () => string, currentRule: Ref<MaskingRule>) {
    const autocompleteInstances = new Map<string, AutocompleteInstanceLike>();
    const fieldPathBeforeSelect = new Map<number, string>();
    const fieldPathLastDotValue = new Map<number, string>();
    const isHandlingSelect = new Map<number, boolean>();

    let cachedSuggestionSource: string | null = null;
    let cachedSuggestionTree: unknown = undefined;
    let activeSchemaTask: MaskingAuxTask<unknown> | null = null;
    let pendingSchemaSource: string | null = null;
    let pendingSchemaPromise: Promise<unknown> | null = null;

    const cancelActiveSchemaTask = () => {
        if (activeSchemaTask) {
            activeSchemaTask.cancel();
            activeSchemaTask = null;
        }
        pendingSchemaSource = null;
        pendingSchemaPromise = null;
    };

    watch(jsonData, () => {
        cancelActiveSchemaTask();
        cachedSuggestionSource = null;
        cachedSuggestionTree = undefined;
    });

    const setFieldPathAutocompleteRef = (id: string, instance: unknown) => {
        if (instance && typeof instance === 'object') {
            autocompleteInstances.set(id, instance as AutocompleteInstanceLike);
        } else {
            autocompleteInstances.delete(id);
        }
    };

    const getAutocompleteInstanceByIndex = (pathIndex?: number): AutocompleteInstanceLike | undefined => {
        if (pathIndex === undefined || pathIndex < 0 || pathIndex >= currentRule.value.fieldPaths.length) return undefined;
        const fieldPathConfig = currentRule.value.fieldPaths[pathIndex];
        return autocompleteInstances.get(fieldPathConfig.id || String(pathIndex));
    };

    const clearFieldPathInputCaches = () => {
        fieldPathBeforeSelect.clear();
        fieldPathLastDotValue.clear();
        isHandlingSelect.clear();
    };

    const disposeAutocompleteCache = () => {
        cancelActiveSchemaTask();
        cachedSuggestionSource = null;
        cachedSuggestionTree = undefined;
        clearFieldPathInputCaches();
        autocompleteInstances.clear();
    };

    const getSuggestionTree = (): unknown => {
        const source = jsonData();
        if (!source || !source.trim() || source.length > AUTOCOMPLETE_MAX_SOURCE_CHARS) {
            cachedSuggestionSource = '';
            cachedSuggestionTree = undefined;
            return undefined;
        }
        if (cachedSuggestionSource !== source) {
            cachedSuggestionSource = source;
            cachedSuggestionTree = parseJsonForAutocomplete(source);
        }
        return cachedSuggestionTree;
    };

    const startOrReuseLargeSchemaTask = (source: string): Promise<unknown> => {
        if (pendingSchemaSource === source && pendingSchemaPromise) return pendingSchemaPromise;
        cancelActiveSchemaTask();
        const task = startAutocompleteSchemaTask(source);
        activeSchemaTask = task;
        pendingSchemaSource = source;
        const nextPromise = task.promise
            .then((schema) => {
                if (activeSchemaTask === task) {
                    activeSchemaTask = null;
                    pendingSchemaSource = null;
                    pendingSchemaPromise = null;
                }
                if (jsonData() === source) {
                    cachedSuggestionSource = source;
                    cachedSuggestionTree = schema;
                }
                return schema;
            })
            .catch(() => {
                if (activeSchemaTask === task) {
                    activeSchemaTask = null;
                    pendingSchemaSource = null;
                    pendingSchemaPromise = null;
                }
                return undefined;
            });
        pendingSchemaPromise = nextPromise;
        return nextPromise;
    };

    const prefetchAutocompleteSchema = () => {
        const source = jsonData();
        if (!source || !source.trim() || source.length <= AUTOCOMPLETE_MAX_SOURCE_CHARS || source.length > AUTOCOMPLETE_HARD_MAX_SOURCE_CHARS) {
            return;
        }
        if (cachedSuggestionSource === source) return;
        void startOrReuseLargeSchemaTask(source);
    };

    const queryFieldPaths = (queryString: string, cb: (suggestions: PathSuggestion[]) => void) => {
        const source = jsonData();
        if (!source || !source.trim() || source.length > AUTOCOMPLETE_HARD_MAX_SOURCE_CHARS) {
            cb([]);
            return;
        }
        if (source.length <= AUTOCOMPLETE_MAX_SOURCE_CHARS) {
            try {
                cb(resolvePathSuggestions(getSuggestionTree(), queryString));
            } catch {
                cb([]);
            }
            return;
        }
        if (cachedSuggestionSource === source) {
            try {
                cb(resolvePathSuggestions(cachedSuggestionTree, queryString));
            } catch {
                cb([]);
            }
            return;
        }
        void startOrReuseLargeSchemaTask(source).then((schema) => {
            if (jsonData() !== source) {
                cb([]);
                return;
            }
            try {
                cb(resolvePathSuggestions(schema, queryString));
            } catch {
                cb([]);
            }
        });
    };

    const applySuggestionsToInstance = (instance: AutocompleteInstanceLike | undefined, expectedValue: string, suggestions: PathSuggestion[]) => {
        if (!instance) return;
        const inputEl: HTMLInputElement | null = instance.$el?.querySelector
            ? instance.$el.querySelector('input')
            : null;
        if (inputEl && inputEl.value === expectedValue) {
            if (instance.suggestions !== undefined) {
                instance.suggestions = suggestions;
                instance.activated = true;
                instance.loading = false;
            }
            inputEl.focus();
        }
    };

    const handleFieldPathInput = (value: string, pathIndex?: number) => {
        if (pathIndex !== undefined && isHandlingSelect.get(pathIndex)) {
            return;
        }

        if (pathIndex !== undefined) {
            if (!value || !value.trim()) {
                fieldPathBeforeSelect.delete(pathIndex);
                fieldPathLastDotValue.delete(pathIndex);
                return;
            }

            const previousValue = fieldPathBeforeSelect.get(pathIndex);
            if (!value.includes('|')) {
                const prevHasOr = previousValue && previousValue.includes('|');
                const prevHasPathPrefix =
                    previousValue && (previousValue.includes('.') || previousValue.includes(']') || previousValue.includes('|'));
                const valueIsBareKey = value && !value.includes('.') && !value.includes('|');

                if (prevHasOr && !previousValue.startsWith(value)) {
                    return;
                }

                if (!prevHasOr) {
                    const prevEndsWithPathSeparator =
                        previousValue && (previousValue.endsWith('.') || previousValue.endsWith(']') || /\|\s*$/.test(previousValue));

                    if (previousValue && !value.startsWith(previousValue) && !prevEndsWithPathSeparator) {
                        if (prevHasPathPrefix && valueIsBareKey) {
                            return;
                        }
                        fieldPathBeforeSelect.delete(pathIndex);
                    }
                }
            }

            if (value.includes('|')) {
                const orMatches = value.match(/\s*\|\s*/g) || [];
                const orCount = orMatches.length;

                if (orCount > MAX_UNION_BRANCHES - 1) {
                    if (previousValue) {
                        nextTick(() => {
                            const fieldPathConfig = currentRule.value.fieldPaths[pathIndex];
                            if (fieldPathConfig && fieldPathConfig.fieldPath !== previousValue) {
                                fieldPathConfig.fieldPath = previousValue;
                            }
                        });
                    }
                    return;
                }
            }

            if (previousValue && (previousValue.endsWith('.') || previousValue.endsWith(']') || /\|\s*$/.test(previousValue))) {
                let isManualDeletion = false;
                if (previousValue.endsWith('.')) {
                    isManualDeletion = value === previousValue.slice(0, -1);
                } else if (previousValue.endsWith(']')) {
                    isManualDeletion = value === previousValue.slice(0, -1) || value === previousValue.replace(/\*?\]$/, '');
                } else if (/\|\s*$/.test(previousValue)) {
                    const trimmedPrevious = previousValue.replace(/\s*\|\s*$/, '');
                    isManualDeletion = value === trimmedPrevious;
                }

                if (isManualDeletion) {
                    fieldPathBeforeSelect.set(pathIndex, value);
                    return;
                }

                if (value !== previousValue && !value.startsWith(previousValue) && !/\|\s*$/.test(value)) {
                    let keptSeparator = false;
                    if (previousValue.endsWith('.') && value.endsWith('.')) keptSeparator = true;
                    if (previousValue.endsWith(']') && value.endsWith(']')) keptSeparator = true;
                    if (/\|\s*$/.test(previousValue) && /\|\s*$/.test(value)) keptSeparator = true;

                    if (!keptSeparator) {
                        return;
                    }
                }
            }

            fieldPathBeforeSelect.set(pathIndex, value);
            if (value.endsWith('.')) {
                fieldPathLastDotValue.set(pathIndex, value);
            }
        }

        if (value && (value.endsWith('.') || /\s*\|\s*$/.test(value)) && pathIndex !== undefined) {
            nextTick(() => {
                queryFieldPaths(value, (suggestions: PathSuggestion[]) => {
                    applySuggestionsToInstance(getAutocompleteInstanceByIndex(pathIndex), value, suggestions);
                });
            });
        }
    };

    const handleFieldPathSelect = (item: { value?: unknown }, pathIndex?: number) => {
        const selectedValue = typeof item?.value === 'string' ? item.value : '';
        if (!selectedValue) return;
        if (pathIndex === undefined || pathIndex < 0 || pathIndex >= currentRule.value.fieldPaths.length) return;

        isHandlingSelect.set(pathIndex, true);

        const fieldPathConfig = currentRule.value.fieldPaths[pathIndex];
        const savedValue = fieldPathBeforeSelect.get(pathIndex);
        const currentValue = fieldPathConfig.fieldPath || '';

        const newPath = composeSelectedFieldPath(
            savedValue ? savedValue : !currentValue || !currentValue.trim() ? '' : currentValue,
            fieldPathLastDotValue.get(pathIndex),
            selectedValue,
        );
        if (newPath === null) {
            isHandlingSelect.delete(pathIndex);
            return;
        }
        fieldPathConfig.fieldPath = newPath;

        nextTick(() => {
            if (fieldPathConfig.fieldPath !== newPath) {
                fieldPathConfig.fieldPath = newPath;
            }
            isHandlingSelect.delete(pathIndex);
        });

        fieldPathBeforeSelect.delete(pathIndex);
    };

    const handleFieldPathEnter = (event: KeyboardEvent, pathIndex?: number) => {
        if (pathIndex === undefined || pathIndex < 0 || pathIndex >= currentRule.value.fieldPaths.length) return;
        const autocompleteInstance = getAutocompleteInstanceByIndex(pathIndex);
        if (!autocompleteInstance) return;

        const suggestions = autocompleteInstance.suggestions || [];
        const highlightedIndex = autocompleteInstance.highlightedIndex !== undefined ? autocompleteInstance.highlightedIndex : -1;

        if (suggestions.length > 0 && autocompleteInstance.activated) {
            const selectedItem: PathSuggestion | null =
                highlightedIndex >= 0 && highlightedIndex < suggestions.length
                    ? suggestions[highlightedIndex]
                    : suggestions[0] ?? null;

            if (selectedItem) {
                event.preventDefault();
                event.stopPropagation();

                isHandlingSelect.set(pathIndex, true);

                const savedValue = fieldPathBeforeSelect.get(pathIndex);
                if (!savedValue) {
                    const inputEl: HTMLInputElement | null = autocompleteInstance.$el?.querySelector
                        ? autocompleteInstance.$el.querySelector('input')
                        : null;

                    const currentInputValue = inputEl ? inputEl.value || '' : currentRule.value.fieldPaths[pathIndex]?.fieldPath || '';
                    if (currentInputValue) {
                        fieldPathBeforeSelect.set(pathIndex, currentInputValue);
                        if (currentInputValue.endsWith('.')) {
                            fieldPathLastDotValue.set(pathIndex, currentInputValue);
                        }
                    }
                }

                handleFieldPathSelect(selectedItem, pathIndex);
                autocompleteInstance.activated = false;
            }
        }
    };

    return {
        setFieldPathAutocompleteRef,
        clearFieldPathInputCaches,
        disposeAutocompleteCache,
        prefetchAutocompleteSchema,
        queryFieldPaths,
        handleFieldPathInput,
        handleFieldPathSelect,
        handleFieldPathEnter,
    };
}
