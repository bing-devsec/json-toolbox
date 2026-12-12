import { restoreDisplayEscapeText } from '../jsonEngine/formatter';
import { formatJsonText, parseJsonInput, stringifyJsonValue } from '../jsonEngine/service';
import { JsonInputParseError, type JsonFormatterOptions } from '../jsonEngine/types';

import { findEmbeddedJsonStringRepair } from './repairEmbeddedJsonStrings';
import { prepareRepairInput } from './repairEscapeProtector';
import { selectRepairRoots } from './repairRoots';
import { findStringBoundaryRepair, insertMissingObjectCommas } from './repairStringBoundaries';
// Keep the compatibility pipeline, but share the precision-safe lexical normalizer.
import { normalizeRepairValues } from './repairValueTokens';

export type FormatStage = 'parsing' | 'repairing' | 'formatting' | 'saving';
export interface RepairFormatResult { formatted: string; repaired?: string }

export { normalizeRepairValues } from './repairValueTokens';

export async function formatWithOptionalRepair(input: string, options: JsonFormatterOptions, repairEnabled: boolean, onStage: (stage: FormatStage) => void = () => {}): Promise<RepairFormatResult> {
    onStage('parsing');
    try {
        const formatted = formatJsonText(input, options);
        onStage('formatting');
        return { formatted };
    } catch (error) {
        // A formatter/stack/memory error is not a syntax error and must not trigger another expensive parse.
        if (!repairEnabled || !(error instanceof JsonInputParseError)) throw error;
        let parsed;
        onStage('repairing');
        const boundaryCandidate = findStringBoundaryRepair(input);
        if (boundaryCandidate !== undefined) {
            // A second syntax error must not discard an otherwise clear string boundary.
            // Complete only definite object separators, then validate the combined edit once.
            const boundaryRepair = insertMissingObjectCommas(boundaryCandidate);
            let boundaryParsed;
            try {
                // Validate before root selection: surrounding text must not hide a real closing quote.
                boundaryParsed = parseJsonInput(boundaryRepair, options);
            } catch (candidateError) {
                if (!(candidateError instanceof JsonInputParseError)) throw candidateError;
            }
            if (boundaryParsed) {
                onStage('formatting');
                return { repaired: boundaryRepair, formatted: stringifyJsonValue(boundaryParsed.data, boundaryParsed.escapeMap, options) };
            }
        }
        const embeddedRepair = findEmbeddedJsonStringRepair(input);
        if (embeddedRepair !== undefined) {
            const embeddedParsed = parseJsonInput(embeddedRepair, options);
            onStage('formatting');
            return { repaired: embeddedRepair, formatted: stringifyJsonValue(embeddedParsed.data, embeddedParsed.escapeMap, options) };
        }
        const { jsonrepair } = await import('jsonrepair');
        const protectedInput = prepareRepairInput(normalizeRepairValues(selectRepairRoots(input)), Boolean(options.encodingMode));
        let repairedRaw: string;
        try { repairedRaw = jsonrepair(protectedInput.text); }
        catch (error) {
            // Offsets in protected text do not refer to the original editor. Do not expose them as original locations.
            const message = error instanceof Error ? error.message : String(error);
            throw new Error('JSON repair failed: ' + message.replace(/ at position \d+/, ''));
        }
        const repaired = restoreDisplayEscapeText(repairedRaw, protectedInput.escapeMap);
        onStage('parsing');
        if (options.encodingMode && protectedInput.escapeMap.size > 0) {
            parsed = parseJsonInput(repairedRaw, options);
            for (const [placeholder, escape] of protectedInput.escapeMap) {
                parsed.escapeMap.set(placeholder, escape);
            }
        } else {
            parsed = parseJsonInput(repaired, options);
        }
        onStage('formatting');
        return { repaired, formatted: stringifyJsonValue(parsed.data, parsed.escapeMap, options) };
    }
}
