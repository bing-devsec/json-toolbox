import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper } from '../jsonEngine/numberLiteral';

import { invalidGoJSONTagCharacter } from './goJsonTagCharacters';

const INITIALISMS = new Map([
    'ACL', 'API', 'ASCII', 'CPU', 'CSS', 'DNS', 'EOF', 'GUID', 'HTML', 'HTTP', 'HTTPS', 'ID', 'IP',
    'JSON', 'LHS', 'QPS', 'RAM', 'RHS', 'RPC', 'SLA', 'SMTP', 'SQL', 'SSH', 'TCP', 'TLS', 'TTL',
    'UDP', 'UI', 'UID', 'UUID', 'URI', 'URL', 'UTF8', 'VM', 'XML', 'XMPP', 'XSRF', 'XSS',
].map((value) => [value.toLowerCase(), value]));

const COMMON_FIELDS = new Set([
    'id', 'uid', 'uuid', 'name', 'title', 'type', 'status', 'code', 'message', 'msg', 'data', 'meta',
    'result', 'value', 'count', 'total', 'page', 'size', 'list', 'items', 'detail', 'description',
    'desc', 'content', 'label', 'key', 'path', 'url', 'uri', 'ip', 'host', 'port', 'user', 'userid',
    'username', 'email', 'phone', 'mobile', 'age', 'gender', 'address', 'city', 'province', 'country',
    'createdat', 'updatedat', 'deletedat', 'starttime', 'endtime', 'success', 'error', 'enabled', 'disabled',
]);

type JsonObject = Record<string, unknown>;
type GoType =
    | { kind: 'primitive'; name: string }
    | { kind: 'struct'; schema: Schema }
    | { kind: 'slice' | 'map' | 'pointer'; element: GoType };
interface Field {
    key: string;
    name: string;
    type: GoType;
    optional: boolean;
}
interface Shape { keys: string[]; kinds: string[] }
interface Schema {
    name: string;
    slot: string;
    ancestors: Schema[];
    samples: JsonObject[];
    seen: WeakSet<JsonObject>;
    keySets: Map<string, string[]>;
    fieldKinds: Map<string, Set<string>>;
    fields: Field[];
    queued: boolean;
}

const primitive = (name: string): GoType => ({ kind: 'primitive', name });
const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNull = (value: unknown) => value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value));

const exportedName = (value: string): string => {
    const parts = value.replace(/[^a-zA-Z0-9]+/g, ' ').split(/\s+/).filter(Boolean)
        .flatMap((part) => part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) || []);
    const name = parts.map((part) => INITIALISMS.get(part.toLowerCase()) || part[0]!.toUpperCase() + part.slice(1).toLowerCase()).join('') || 'Field';
    return /^\d/.test(name) ? `Field${name}` : name;
};

// Use Go's character table so a newer browser cannot emit a tag that Go silently ignores.
const canUseJsonTag = (key: string): boolean => key !== '' && key !== '-' && !invalidGoJSONTagCharacter.test(key);

const createNameAllocator = (used: Set<string>, reserved?: ReadonlySet<string>) => {
    const nextSuffix = new Map<string, number>();
    return (base: string): string => {
        let name = base;
        if (used.has(name)) {
            let suffix = nextSuffix.get(base) ?? 2;
            do { name = `${base}${suffix++}`; } while (used.has(name) || reserved?.has(name));
            nextSuffix.set(base, suffix);
        }
        used.add(name);
        return name;
    };
};

const decimalSignature = (literal: string): string => {
    const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(literal)!;
    let digits = (match[2]! + (match[3] || '')).replace(/^0+/, '');
    if (!digits) return '0';
    const trimmed = digits.replace(/0+$/, '');
    const exponent = BigInt(match[4] || '0') - BigInt((match[3] || '').length) + BigInt(digits.length - trimmed.length);
    digits = trimmed;
    return `${match[1]}${digits}e${exponent}`;
};

const readNumberLiteral = (value: unknown): string | null => {
    if (typeof value === 'number') {
        if (Object.is(value, -0)) return '-0';
        return Number.isFinite(value) ? String(value) : null;
    }
    if (typeof value === 'bigint') return String(value);
    if (typeof value !== 'string') return null;
    const protectedLiteral = tryParseHighPrecisionWrapper(value);
    return protectedLiteral === null ? null : normalizeJsonNumberLiteral(protectedLiteral);
};

const floatPreservesNumber = (literal: string): boolean => {
    const number = Number(literal);
    if (!Number.isFinite(number)) return false;
    const original = decimalSignature(literal);
    if (original !== decimalSignature(String(number))) return false;
    // Shortest-round-trip text can hide rounding in the stored integer (e.g. 1000000000000000100).
    return !Number.isInteger(number) || Number.isSafeInteger(number) || original === decimalSignature(BigInt(number).toString());
};

const numericType = (literals: string[]): GoType => {
    // Go integer types cannot retain the sign of zero.
    if (literals.some((literal) => literal === '-0' || /[.eE]/.test(literal))) {
        return primitive(literals.every(floatPreservesNumber) ? 'float64' : 'json.Number');
    }
    const integers = literals.map((literal) => BigInt(literal));
    const fits = (min: bigint, max: bigint) => integers.every((value) => value >= min && value <= max);
    if (fits(-2147483648n, 2147483647n)) return primitive('int');
    if (fits(-9223372036854775808n, 9223372036854775807n)) return primitive('int64');
    if (fits(0n, 18446744073709551615n)) return primitive('uint64');
    return primitive('json.Number');
};

// A heterogeneous value decoded as any would turn every number into float64.
const needsRawMessage = (values: unknown[]): boolean => {
    const pending = [...values];
    const seen = new WeakSet<object>();
    while (pending.length) {
        const value = pending.pop();
        const literal = readNumberLiteral(value);
        if (literal !== null) {
            if (!floatPreservesNumber(literal)) return true;
        } else if (value && typeof value === 'object' && !seen.has(value)) {
            seen.add(value);
            for (const child of Object.values(value)) pending.push(child);
        }
    }
    return false;
};

const valueKind = (value: unknown): string => {
    if (isNull(value)) return 'unknown';
    if (readNumberLiteral(value) !== null) return 'number';
    if (Array.isArray(value)) return 'array';
    return typeof value;
};

const shapeOf = (value: JsonObject): Shape => {
    const keys = Object.keys(value).sort();
    return { keys, kinds: keys.map((key) => valueKind(value[key])) };
};

const mapLike = (value: JsonObject, keys = Object.keys(value)): boolean => {
    if (!keys.length) return false;
    const indexPatterns = [/^\d+$/, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, /^[a-z]{2,3}(?:[-_](?:[A-Z]{2}|\d{3}|[A-Za-z]{4,8}))+$/];
    if (indexPatterns.some((pattern) => keys.every((key) => pattern.test(key)))) return true;
    const suffixPattern = /^(?:[a-z][a-z0-9]*[-_])+\d+$/i;
    const suffixes = keys.filter((key) => suffixPattern.test(key)).length;
    // A few similarly shaped business properties (billing/shipping, source/target) are not dictionary evidence.
    if (keys.length < 8 && suffixes < 2) return false;
    const values = keys.map((key) => value[key]).filter((child) => !isNull(child));
    if (!values.length) return false;
    let score = keys.length <= 2 ? -1 : keys.length <= 4 ? -2 : keys.length >= 8 ? 1 : 0;
    const count = (pattern: RegExp) => keys.filter((key) => pattern.test(key)).length;
    for (const pattern of [/^\d+$/, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i]) {
        const matches = count(pattern);
        if (matches === keys.length) score += 4;
        else if (matches >= 2 && matches >= Math.ceil(keys.length / 2)) score += 3;
    }
    const locales = count(/^[a-z]{2,3}(?:[-_](?:[A-Z]{2}|\d{3}|[A-Za-z]{4,8}))+$/);
    if (locales === keys.length) score += 3;
    else if (locales >= 2 && locales >= Math.ceil(keys.length / 2)) score += 2;
    if (suffixes >= 2 && suffixes >= Math.ceil(keys.length / 2)) score += 2;
    if (keys.filter((key) => COMMON_FIELDS.has(key.toLowerCase().replace(/[^a-z0-9]/g, ''))).length >= Math.ceil(keys.length * 0.6)) score -= 3;
    const kinds = new Set(values.map((child) => isObject(child) ? JSON.stringify(shapeOf(child)) : valueKind(child)));
    if (kinds.size === 1) score += valueKind(values[0]) === 'object' ? 4 : 3;
    else score -= kinds.size >= 3 ? 3 : 1;
    return score >= 3;
};

const needsMapForRecords = (nonEmpty: JsonObject[]): boolean => {
    return nonEmpty.length > 0 && nonEmpty.every((object) => {
        // Symbol-only keys provide no naming evidence. A name such as "doc,value"
        // still identifies a field, independently of Go's struct-tag syntax.
        const namedKeys = Object.keys(object).filter((key) => /[\p{L}\p{N}]/u.test(key));
        return !namedKeys.length || mapLike(object, namedKeys);
    });
};

const nullable = (type: GoType): GoType =>
    type.kind === 'struct' || (type.kind === 'primitive' && !['any', 'json.RawMessage'].includes(type.name))
        ? { kind: 'pointer', element: type } : type;

const typeText = (type: GoType): string => {
    const prefixes = { slice: '[]', map: 'map[string]', pointer: '*' };
    let prefix = '';
    while (type.kind !== 'primitive' && type.kind !== 'struct') {
        prefix += prefixes[type.kind];
        type = type.element;
    }
    return prefix + (type.kind === 'primitive' ? type.name : type.schema.name);
};

// Go's JSON decoder replaces lone UTF-16 surrogates with U+FFFD. Quote keys
// for Go source as well as JSON (an unescaped BOM is illegal inside a Go file).
const goKeyLiteral = (key: string): string =>
    JSON.stringify(key.replace(/[\uD800-\uDFFF]/gu, '\uFFFD')).replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => {
        const point = char.codePointAt(0)!;
        return point <= 0xffff ? '\\u' + point.toString(16).padStart(4, '0') : '\\U' + point.toString(16).padStart(8, '0');
    });

const customKeyMethods = (typeName: string, fields: Field[]): string => {
    const writes = fields.map((field) => {
        const assignment = `extra[${goKeyLiteral(field.key)}] = v.${field.name}`;
        return field.optional
            ? `    if v.${field.name} != nil {\n        ${assignment}\n    }`
            : `    ${assignment}`;
    });
    const reads = fields.map((field) => `    if raw, ok := members[${goKeyLiteral(field.key)}]; ok {
        if err := json.Unmarshal(raw, &v.${field.name}); err != nil {
            return err
        }
    }`);
    return `func (v ${typeName}) MarshalJSON() ([]byte, error) {
    type plain ${typeName}
    fields, err := json.Marshal(plain(v))
    if err != nil {
        return nil, err
    }
    extra := make(map[string]any, ${fields.length})
${writes.join('\n')}
    if len(extra) == 0 {
        return fields, nil
    }
    encoded, err := json.Marshal(extra)
    if err != nil {
        return nil, err
    }
    if len(fields) == 2 { // No named fields were emitted.
        return encoded, nil
    }
    // Join two encoded objects without decoding their values again.
    fields[len(fields)-1] = ','
    return append(fields, encoded[1:]...), nil
}

func (v *${typeName}) UnmarshalJSON(data []byte) error {
    type plain ${typeName}
    if err := json.Unmarshal(data, (*plain)(v)); err != nil {
        return err
    }
    var members map[string]json.RawMessage
    if err := json.Unmarshal(data, &members); err != nil {
        return err
    }
${reads.join('\n')}
    return nil
}`;
};

export const convertJsonToGo = (input: unknown): string => {
    const allocateTypeName = createNameAllocator(new Set(['Root']));
    const slots = new Map<string, Schema>();
    const pending: Schema[] = [];
    const shapeCache = new WeakMap<JsonObject, Shape>();
    const shape = (value: JsonObject): Shape => {
        let result = shapeCache.get(value);
        if (!result) { result = shapeOf(value); shapeCache.set(value, result); }
        return result;
    };
    const appendSamples = (schema: Schema, objects: JsonObject[]): boolean => {
        let changed = false;
        for (const object of objects) {
            if (schema.seen.has(object)) continue;
            schema.seen.add(object);
            schema.samples.push(object);
            const { keys, kinds } = shape(object);
            schema.keySets.set(JSON.stringify(keys), keys);
            keys.forEach((key, i) => {
                const kind = kinds[i]!;
                if (kind === 'unknown') return;
                let known = schema.fieldKinds.get(key);
                if (!known) { known = new Set(); schema.fieldKinds.set(key, known); }
                known.add(kind);
            });
            changed = true;
        }
        if (changed && !schema.queued) { schema.queued = true; pending.push(schema); }
        return changed;
    };
    const matchesAncestor = (schema: Schema, objects: JsonObject[], allowAdditionalKeys = true): boolean => {
        let exactKeys = false;
        for (const object of objects) {
            const { keys, kinds } = shape(object);
            if (!keys.length) return false;
            if (schema.keySets.has(JSON.stringify(keys))) {
                exactKeys = true;
            } else {
                // A sibling can extend a known node, but unrelated records stay out of the ancestor.
                if (!allowAdditionalKeys) return false;
                const extendsKnownKeys = Array.from(schema.keySets.values()).some((known) =>
                    known.length > 0 && known.every((key) => Object.hasOwn(object, key)));
                if (!extendsKnownKeys) return false;
            }
            for (const [index, key] of keys.entries()) {
                const kind = kinds[index]!;
                const known = schema.fieldKinds.get(key);
                if (kind !== 'unknown' && known && !known.has(kind)) return false;
            }
        }
        return exactKeys;
    };
    const appendTaggedLeaves = (schema: Schema, recursiveKey: string, next: JsonObject[]) => {
        // A repeated branch can end in a differently shaped record. Require the same
        // terminal on another child edge and a distinct, consistent tag for each shape.
        if (schema.keySets.size !== 1 || !next.length) return;
        const leaf = next.find((object) => Object.values(object).every((v) => v === null || typeof v !== 'object'));
        if (!leaf) return;
        const leafShape = shape(leaf);
        const common = leafShape.keys.filter((key) => schema.fieldKinds.has(key));
        if (common.length !== 1 || leafShape.keys.length < 2 || needsMapForRecords([leaf])) return;
        const tag = common[0]!;
        const branchTag = schema.samples[0]![tag];
        if (valueKind(branchTag) !== 'string' || valueKind(leaf[tag]) !== 'string' || branchTag === leaf[tag]) return;

        const signature = JSON.stringify(leafShape);
        const leaves: JsonObject[] = [];
        let otherEdge = false;
        for (const branch of schema.samples) {
            if (branch[tag] !== branchTag) return;
            for (const [key, child] of Object.entries(branch)) {
                if (!isObject(child)) continue;
                if (child[tag] === branchTag && matchesAncestor(schema, [child], false)) continue;
                if (child[tag] !== leaf[tag] || JSON.stringify(shape(child)) !== signature) return;
                leaves.push(child);
                if (key !== recursiveKey) otherEdge = true;
            }
        }
        if (otherEdge) appendSamples(schema, leaves);
    };
    const appendRecursiveSamples = (schema: Schema, objects: JsonObject[], key: string, slot: string) => {
        const fieldSlot = `${schema.slot}/${JSON.stringify(key)}`;
        const arrayField = slot === `${fieldSlot}/[]`;
        let level = objects;
        while (appendSamples(schema, level) && (slot === fieldSlot || arrayField)) {
            // Only accelerate the same recursive edge. Other fields get their own inference pass.
            const values = level.map((object) => object[key]).filter((value) => !isNull(value));
            if (arrayField && !values.every(Array.isArray)) break;
            const next = arrayField ? values.flat().filter((value) => !isNull(value)) : values;
            // Non-identical key sets still need the ordinary map and struct-tag checks.
            if (!next.every(isObject)) break;
            if (!matchesAncestor(schema, next, false)) {
                if (!arrayField) appendTaggedLeaves(schema, key, next);
                break;
            }
            if (needsMapForRecords(next)) break;
            level = next;
        }
    };
    const unknownType = (values: unknown[]) => primitive(needsRawMessage(values) ? 'json.RawMessage' : 'any');

    const inferStruct = (objects: JsonObject[], preferred: string, slot: string, ancestors: Schema[]): GoType => {
        const ancestor = [...ancestors].reverse().find((schema) => matchesAncestor(schema, objects));
        if (ancestor) {
            appendRecursiveSamples(ancestor, objects, preferred, slot);
            return { kind: 'struct', schema: ancestor };
        }
        let schema = slots.get(slot);
        if (!schema) {
            schema = {
                name: slot === '$' ? 'Root' : allocateTypeName(exportedName(preferred)), slot, ancestors,
                samples: [], seen: new WeakSet(), keySets: new Map(), fieldKinds: new Map(), fields: [], queued: false,
            };
            slots.set(slot, schema);
        }
        appendSamples(schema, objects);
        return { kind: 'struct', schema };
    };

    // A short set of arbitrary keys can still index recursive nodes: each key must
    // repeat the same identity field in a child with the parent's observed shape.
    const isKeyedTree = (groups: JsonObject[], parent: Schema | undefined, field: string, slot: string): boolean => {
        const first = groups[0];
        if (!first || !parent || slot !== `${parent.slot}/${JSON.stringify(field)}`) return false;
        const firstKey = Object.keys(first)[0]!;
        const firstChild = first[firstKey];
        if (!isObject(firstChild)) return false;
        let identifiers = Object.keys(firstChild).filter((name) => firstChild[name] === firstKey);
        if (!identifiers.length || !matchesAncestor(parent, [firstChild], false)) return false;
        const expectedShape = JSON.stringify(shape(firstChild));
        let multipleKeys = false;
        for (const group of groups) {
            for (const key of Object.keys(group)) {
                const child = group[key];
                if (!isObject(child) || JSON.stringify(shape(child)) !== expectedShape) return false;
                identifiers = identifiers.filter((name) => child[name] === key);
                if (!identifiers.length) return false;
                if (key !== firstKey) multipleKeys = true;
            }
        }
        return multipleKeys;
    };

    const infer = (values: unknown[], preferred: string, slot: string, ancestors: Schema[]): GoType => {
        const containers: ('slice' | 'map')[] = [];
        let type: GoType;
        while (true) {
            const nonNull = values.filter((value) => !isNull(value));
            const kinds = new Set(nonNull.map(valueKind));
            if (!nonNull.length) {
                type = primitive('any');
            } else if (kinds.size !== 1) {
                type = unknownType(values);
            } else if (kinds.has('number')) {
                type = numericType(nonNull.map((value) => readNumberLiteral(value)!));
            } else if (kinds.has('string') || kinds.has('boolean')) {
                type = primitive(kinds.has('string') ? 'string' : 'bool');
            } else if (kinds.has('array')) {
                values = (nonNull as unknown[][]).flat();
                containers.push('slice');
                if (slot === '$') preferred = 'Item';
                slot += '/[]';
                continue;
            } else if (kinds.has('object')) {
                const objects = nonNull as JsonObject[];
                const nonEmpty = objects.filter((object) => Object.keys(object).length);
                if (needsMapForRecords(nonEmpty)
                    || isKeyedTree(nonEmpty, ancestors.at(-1), preferred, slot)) {
                    values = objects.flatMap((object) => Object.values(object));
                    containers.push('map');
                    preferred += 'Value';
                    slot += '/{}';
                    continue;
                }
                type = inferStruct(objects, preferred, slot, ancestors);
            } else {
                type = unknownType(values);
            }
            if (nonNull.length !== values.length) type = nullable(type);
            break;
        }
        // Slices and maps already represent null. Only the innermost type needs nullable().
        for (const kind of containers.reverse()) type = { kind, element: type };
        return type;
    };

    const root = infer([input], 'Root', '$', []);
    for (let index = 0; index < pending.length; index++) {
        const schema = pending[index]!;
        schema.queued = false;
        const samples = [...schema.samples];
        const fieldValues = new Map<string, unknown[]>();
        for (const sample of samples) for (const [key, value] of Object.entries(sample)) {
            let values = fieldValues.get(key);
            if (!values) { values = []; fieldValues.set(key, values); }
            values.push(value);
        }
        const hasEmptyKey = fieldValues.delete('');
        const reservedNames = new Set([...fieldValues.keys()].map(exportedName));
        const customJSON = hasEmptyKey || [...fieldValues.keys()].some((key) => !canUseJsonTag(key));
        const allocateFieldName = createNameAllocator(new Set(customJSON ? ['MarshalJSON', 'UnmarshalJSON'] : []), reservedNames);
        schema.fields = [...fieldValues].map(([key, values]) => {
            const name = allocateFieldName(exportedName(key));
            const optional = values.length < samples.length;
            let type = infer(values, key, `${schema.slot}/${JSON.stringify(key)}`, [...schema.ancestors, schema]);
            if (optional) {
                if (values.some(isNull)) {
                    // RawMessage distinguishes an absent field (nil) from explicit null (the bytes "null").
                    type = primitive('json.RawMessage');
                } else if (type.kind !== 'pointer') {
                    type = { kind: 'pointer', element: type };
                }
            }
            return { key, name, type, optional };
        });
        if (hasEmptyKey) {
            schema.fields.push({ key: '', name: allocateFieldName('EmptyKey'), type: primitive('json.RawMessage'), optional: true });
        }
    }

    // Emit only reachable definitions; provisional map/struct choices may have left obsolete schemas.
    const types: GoType[] = [root];
    const reachable: Schema[] = [];
    const visited = new Set<Schema>();
    let importsJson = false;
    for (let index = 0; index < types.length; index++) {
        const type = types[index]!;
        if (type.kind === 'primitive') {
            if (type.name.startsWith('json.')) importsJson = true;
        } else if (type.kind === 'struct') {
            if (!visited.has(type.schema)) {
                visited.add(type.schema);
                reachable.push(type.schema);
                for (const field of type.schema.fields) types.push(field.type);
            }
        } else {
            types.push(type.element);
        }
    }

    // A struct-by-value cycle is illegal in Go. Slices, maps and pointers already break that cycle.
    const state = new Map<Schema, 'visiting' | 'done'>();
    for (const start of reachable) {
        if (state.has(start)) continue;
        const stack = [{ schema: start, index: 0 }];
        state.set(start, 'visiting');
        while (stack.length) {
            const frame = stack[stack.length - 1]!;
            const field = frame.schema.fields[frame.index++];
            if (!field) { state.set(frame.schema, 'done'); stack.pop(); continue; }
            if (field.type.kind !== 'struct') continue;
            const target = field.type.schema;
            if (state.get(target) === 'visiting') field.type = { kind: 'pointer', element: field.type };
            else if (!state.has(target)) { state.set(target, 'visiting'); stack.push({ schema: target, index: 0 }); }
        }
    }

    const definitions = reachable.reverse().map((schema) => {
        const customFields = schema.fields.filter((field) => !canUseJsonTag(field.key));
        const fields = schema.fields.map((field) => {
            if (!canUseJsonTag(field.key)) {
                return `    ${field.name} ${typeText(field.type)} \`json:"-"\` // JSON key ${goKeyLiteral(field.key)}`;
            }
            const tag = JSON.stringify(`${field.key}${field.optional ? ',omitempty' : ''}`);
            return `    ${field.name} ${typeText(field.type)} \`json:${tag}\``;
        });
        const declaration = `type ${schema.name} struct {\n${fields.length ? fields.join('\n') + '\n' : ''}}`;
        if (!customFields.length) return declaration;
        importsJson = true;
        return `${declaration}\n\n${customKeyMethods(schema.name, customFields)}`;
    });
    if (root.kind !== 'struct') {
        const externalAlias = root.kind === 'primitive' && root.name.startsWith('json.') ? '= ' : '';
        definitions.push(`type Root ${externalAlias}${typeText(root)}`);
    }
    return `${importsJson ? 'import "encoding/json"\n\n' : ''}${definitions.join('\n\n')}`;
};
