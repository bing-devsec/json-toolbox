import { nextTick, ref, watch, type Ref } from 'vue';

import type { MaskingRule } from '../utils/masking/maskingEngine';
import { parseJsonForAutocomplete, resolvePathSuggestions, type PathSuggestion } from '../utils/masking/pathAutocomplete';

import { composeSelectedFieldPath } from './dataMaskingDialogHelpers';

export interface AutocompleteInstanceLike {
    $el?: HTMLElement | null;
    suggestions?: PathSuggestion[];
    activated?: boolean;
    loading?: boolean;
    highlightedIndex?: number;
}

export function useMaskingFieldPathAutocomplete(
    jsonData: () => string,
    currentRule: Ref<MaskingRule>,
) {
    const fieldPathAutocompleteRef = ref<AutocompleteInstanceLike | AutocompleteInstanceLike[] | null>(null);
    const fieldPathBeforeSelect = ref<Map<number, string>>(new Map());
    const fieldPathLastDotValue = ref<Map<number, string>>(new Map());
    const isHandlingSelect = ref<Map<number, boolean>>(new Map());

    let cachedSuggestionSource: string | null = null;
    let cachedSuggestionTree: unknown = undefined;

    watch(jsonData, () => {
        cachedSuggestionSource = null;
        cachedSuggestionTree = undefined;
    });

    const clearFieldPathInputCaches = () => {
        fieldPathBeforeSelect.value.clear();
        fieldPathLastDotValue.value.clear();
        isHandlingSelect.value.clear();
    };

    const getSuggestionTree = (): unknown => {
        const source = jsonData();
        if (!source || !source.trim()) {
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

    const queryFieldPaths = (queryString: string, cb: (suggestions: PathSuggestion[]) => void) => {
        const source = jsonData();
        if (!source || !source.trim()) {
            cb([]);
            return;
        }
        try {
            cb(resolvePathSuggestions(getSuggestionTree(), queryString));
        } catch {
            cb([]);
        }
    };

    const applySuggestionsToInstance = (
        instance: AutocompleteInstanceLike | undefined,
        expectedValue: string,
        suggestions: PathSuggestion[],
    ) => {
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
        if (pathIndex !== undefined && isHandlingSelect.value.get(pathIndex)) {
            return;
        }

        if (pathIndex !== undefined) {
            if (!value || !value.trim()) {
                fieldPathBeforeSelect.value.delete(pathIndex);
                fieldPathLastDotValue.value.delete(pathIndex);
                return;
            }

            const previousValue = fieldPathBeforeSelect.value.get(pathIndex);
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
                        fieldPathBeforeSelect.value.delete(pathIndex);
                    }
                }
            }

            if (value.includes('|')) {
                const orMatches = value.match(/\s*\|\s*/g) || [];
                const orCount = orMatches.length;
                const endsWithOr = /\s*\|\s*$/.test(value);

                if ((orCount >= 4 && !endsWithOr) || orCount > 4) {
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
                    fieldPathBeforeSelect.value.set(pathIndex, value);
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

            fieldPathBeforeSelect.value.set(pathIndex, value);
            if (value.endsWith('.')) {
                fieldPathLastDotValue.value.set(pathIndex, value);
            }
        }

        if (value && value.endsWith('.')) {
            nextTick(() => {
                queryFieldPaths(value, (suggestions: PathSuggestion[]) => {
                    if (!fieldPathAutocompleteRef.value) return;
                    const refs = Array.isArray(fieldPathAutocompleteRef.value)
                        ? fieldPathAutocompleteRef.value
                        : [fieldPathAutocompleteRef.value];
                    refs.forEach((autocompleteInstance) => applySuggestionsToInstance(autocompleteInstance, value, suggestions));
                });
            });
        }

        if (value && /\s*\|\s*$/.test(value)) {
            nextTick(() => {
                queryFieldPaths(value, (suggestions: PathSuggestion[]) => {
                    if (!fieldPathAutocompleteRef.value || pathIndex === undefined) return;
                    const refs = Array.isArray(fieldPathAutocompleteRef.value)
                        ? fieldPathAutocompleteRef.value
                        : [fieldPathAutocompleteRef.value];
                    applySuggestionsToInstance(refs[pathIndex], value, suggestions);
                });
            });
        }
    };

    const handleFieldPathSelect = (item: { value?: unknown }, pathIndex?: number) => {
        const selectedValue = typeof item?.value === 'string' ? item.value : '';
        if (!selectedValue) return;
        if (pathIndex === undefined || pathIndex < 0 || pathIndex >= currentRule.value.fieldPaths.length) return;

        isHandlingSelect.value.set(pathIndex, true);

        const fieldPathConfig = currentRule.value.fieldPaths[pathIndex];
        const savedValue = fieldPathBeforeSelect.value.get(pathIndex);
        const currentValue = fieldPathConfig.fieldPath || '';

        const newPath = composeSelectedFieldPath(
            savedValue ? savedValue : !currentValue || !currentValue.trim() ? '' : currentValue,
            fieldPathLastDotValue.value.get(pathIndex),
            selectedValue,
        );
        if (newPath === null) {
            isHandlingSelect.value.delete(pathIndex);
            return;
        }
        fieldPathConfig.fieldPath = newPath;

        nextTick(() => {
            if (fieldPathConfig.fieldPath !== newPath) {
                fieldPathConfig.fieldPath = newPath;
            }
            isHandlingSelect.value.delete(pathIndex);
        });

        fieldPathBeforeSelect.value.delete(pathIndex);
    };

    const handleFieldPathEnter = (event: KeyboardEvent, pathIndex?: number) => {
        if (pathIndex === undefined || pathIndex < 0 || pathIndex >= currentRule.value.fieldPaths.length) return;
        if (!fieldPathAutocompleteRef.value) return;

        const refs = Array.isArray(fieldPathAutocompleteRef.value)
            ? fieldPathAutocompleteRef.value
            : [fieldPathAutocompleteRef.value];

        const autocompleteInstance = refs[pathIndex];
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

                isHandlingSelect.value.set(pathIndex, true);

                const savedValue = fieldPathBeforeSelect.value.get(pathIndex);
                if (!savedValue) {
                    const inputEl: HTMLInputElement | null = autocompleteInstance.$el?.querySelector
                        ? autocompleteInstance.$el.querySelector('input')
                        : null;

                    const currentInputValue = inputEl ? inputEl.value || '' : currentRule.value.fieldPaths[pathIndex]?.fieldPath || '';
                    if (currentInputValue) {
                        fieldPathBeforeSelect.value.set(pathIndex, currentInputValue);
                        if (currentInputValue.endsWith('.')) {
                            fieldPathLastDotValue.value.set(pathIndex, currentInputValue);
                        }
                    }
                }

                handleFieldPathSelect(selectedItem, pathIndex);
                autocompleteInstance.activated = false;
            }
        }
    };

    return {
        fieldPathAutocompleteRef,
        clearFieldPathInputCaches,
        queryFieldPaths,
        handleFieldPathInput,
        handleFieldPathSelect,
        handleFieldPathEnter,
    };
}
