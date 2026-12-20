import type { MaskTxt } from '../../../utils/i18n/dataMasking';
import type { RuleValidationError } from '../../../utils/masking/maskingEngine';

export const formatRuleSaveTime = (now: Date = new Date()): string => {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}`;
};

export const resolveMaskingValidationErrorMessage = (error: RuleValidationError, maskTxt: MaskTxt): string => {
    const num = (error.pathIndex ?? 0) + 1;
    switch (error.code) {
        case 'ruleNameEmpty':
            return maskTxt.msgRuleNameEmpty;
        case 'ruleNameTooLong':
            return maskTxt.msgRuleNameTooLong;
        case 'fieldPathRequired':
            return maskTxt.msgFieldPathRequired;
        case 'fieldPathEmpty':
            return maskTxt.msgFieldPathEmpty(num);
        case 'fieldPathTooLong':
            return maskTxt.msgFieldPathTooLong(num);
        case 'fieldPathTooManyBranches':
            return maskTxt.msgFieldPathTooManyBranches(num);
        case 'fieldPathInvalidArrayIndex':
            return maskTxt.msgFieldPathInvalidArrayIndex(num);
        case 'fixedValueTooLong':
            return maskTxt.msgFixedValueTooLong(num);
        case 'prefixRange':
            return maskTxt.msgPrefixRange(num);
        case 'suffixRange':
            return maskTxt.msgSuffixRange(num);
    }
};

export const extractPromptInputValue = (promptResult: unknown): string => {
    if (typeof promptResult === 'object' && promptResult !== null && 'value' in promptResult) {
        return String((promptResult as { value?: unknown }).value ?? '');
    }
    return '';
};

export const composeSelectedFieldPath = (currentBeforeValue: string, lastDotValue: string | undefined, selectedValue: string): string | null => {
    let beforeSelectValue = currentBeforeValue;
    if (selectedValue.startsWith('[') && beforeSelectValue === selectedValue) {
        if (lastDotValue && lastDotValue.endsWith('.') && lastDotValue.slice(0, -1) === selectedValue) {
            beforeSelectValue = lastDotValue;
        }
    }

    let pathBeforeOr = '';
    let pathAfterOr = '';
    let orOperator = '';

    if (beforeSelectValue.includes('|')) {
        const lastOrMatch = beforeSelectValue.match(/(.+?)(\s*\|\s*)$/);

        if (lastOrMatch) {
            pathBeforeOr = lastOrMatch[1];
            orOperator = lastOrMatch[2];
            pathAfterOr = '';
        } else {
            const orOperatorRegex = /(\s*\|\s*)/g;
            let lastOrIndex = -1;
            let lastOrMatchResult: RegExpMatchArray | null = null;
            let match: RegExpMatchArray | null;

            while ((match = orOperatorRegex.exec(beforeSelectValue)) !== null) {
                if (match.index !== undefined) {
                    lastOrIndex = match.index;
                    lastOrMatchResult = match;
                }
            }

            if (lastOrIndex !== -1 && lastOrMatchResult) {
                pathBeforeOr = beforeSelectValue.substring(0, lastOrIndex);
                orOperator = lastOrMatchResult[1];
                pathAfterOr = beforeSelectValue.substring(lastOrIndex + lastOrMatchResult[1].length);
            } else {
                pathAfterOr = beforeSelectValue;
            }
        }
    } else {
        pathAfterOr = beforeSelectValue;
    }

    if (pathBeforeOr) {
        const orCount = (pathBeforeOr.match(/\s*\|\s*/g) || []).length;
        if (orCount >= 4) {
            return null;
        }
    }

    let newPathAfterOr: string;

    if (pathAfterOr === selectedValue) {
        newPathAfterOr = selectedValue;
    } else if (pathAfterOr.endsWith('.')) {
        newPathAfterOr = selectedValue.startsWith('[') ? pathAfterOr.slice(0, -1) + selectedValue : pathAfterOr + selectedValue;
    } else if (pathAfterOr.endsWith(']')) {
        newPathAfterOr = selectedValue.startsWith('[') ? pathAfterOr + selectedValue : pathAfterOr + '.' + selectedValue;
    } else if (pathAfterOr.startsWith(selectedValue)) {
        newPathAfterOr = pathAfterOr;
    } else if (selectedValue.startsWith(pathAfterOr)) {
        newPathAfterOr = selectedValue;
    } else {
        const lastDotIndex = pathAfterOr.lastIndexOf('.');
        const lastBracketIndex = pathAfterOr.lastIndexOf(']');
        const pathEndIndex = Math.max(lastDotIndex, lastBracketIndex);

        if (pathEndIndex !== -1) {
            const completedPath = pathAfterOr.substring(0, pathEndIndex + 1);
            if (pathAfterOr[pathEndIndex] === ']' && !selectedValue.startsWith('[')) {
                newPathAfterOr = completedPath + '.' + selectedValue;
            } else {
                newPathAfterOr = completedPath + selectedValue;
            }
        } else {
            newPathAfterOr = selectedValue;
        }
    }

    return pathBeforeOr ? `${pathBeforeOr}${orOperator}${newPathAfterOr}` : newPathAfterOr;
};
