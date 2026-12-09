import { normalizeJsonNumberLiteral, tryParseHighPrecisionWrapper } from '../jsonEngine/numberLiteral';

export const INITIALISMS = new Map(
    [
        'ACL', 'API', 'ASCII', 'CPU', 'CSS', 'DNS', 'EOF', 'GUID', 'HTML', 'HTTP', 'HTTPS', 'ID', 'IP',
        'JSON', 'LHS', 'QPS', 'RAM', 'RHS', 'RPC', 'SLA', 'SMTP', 'SQL', 'SSH', 'TCP', 'TLS', 'TTL',
        'UDP', 'UI', 'UID', 'UUID', 'URI', 'URL', 'UTF8', 'VM', 'XML', 'XMPP', 'XSRF', 'XSS',
    ].map((value) => [value.toLowerCase(), value] as const),
);

const COMMON_FIELDS = new Set([
    'id', 'uid', 'uuid', 'name', 'title', 'type', 'status', 'code', 'message', 'msg', 'data', 'meta',
    'result', 'value', 'count', 'total', 'page', 'size', 'list', 'items', 'detail', 'description',
    'desc', 'content', 'label', 'key', 'path', 'url', 'uri', 'ip', 'host', 'port', 'user', 'userid',
    'username', 'email', 'phone', 'mobile', 'age', 'gender', 'address', 'city', 'province', 'country',
    'createdat', 'updatedat', 'deletedat', 'starttime', 'endtime', 'success', 'error', 'enabled', 'disabled',
]);

type JsonObject = Record<string, unknown>;

export type NumberKind = 'int32' | 'int64' | 'uint64' | 'bigint' | 'float64' | 'decimal';

export type SchemaType =
    | { kind: 'any' }
    | { kind: 'string' }
    | { kind: 'boolean' }
    | { kind: 'number'; numberKind: NumberKind }
    | { kind: 'object'; schema: ObjectSchema }
    | { kind: 'array'; element: SchemaType }
    | { kind: 'map'; value: SchemaType }
    | { kind: 'nullable'; inner: SchemaType };

export interface ObjectField {
    key: string;
    type: SchemaType;
    optional: boolean;
    nullable: boolean;
}

export interface ObjectSchema {
    id: number;
    preferredName: string;
    slot: string;
    ancestors: ObjectSchema[];
    samples: JsonObject[];
    seen: WeakSet<JsonObject>;
    keySets: Map<string, string[]>;
    fieldKinds: Map<string, Set<string>>;
    fields: ObjectField[];
    queued: boolean;
}

export interface InferredJsonSchema {
    root: SchemaType;
    schemas: ObjectSchema[];
}

interface Shape {
    keys: string[];
    kinds: string[];
}

const ANY_TYPE: SchemaType = { kind: 'any' };
const STRING_TYPE: SchemaType = { kind: 'string' };
const BOOLEAN_TYPE: SchemaType = { kind: 'boolean' };

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNull = (value: unknown): boolean => value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value));

export const splitIdentifierParts = (raw: string): string[] => {
    return raw
        .replace(/[^a-zA-Z0-9]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((part) => part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) || []);
};

export const toPascalCase = (raw: string, fallback = 'Field', digitPrefix = 'Field'): string => {
    const parts = splitIdentifierParts(raw);
    const name = parts
        .map((part) => INITIALISMS.get(part.toLowerCase()) || part[0]!.toUpperCase() + part.slice(1).toLowerCase())
        .join('') || fallback;
    return /^\d/.test(name) ? `${digitPrefix}${name}` : name;
};

export const toCamelCase = (raw: string, fallback = 'field', digitPrefix = 'field'): string => {
    const parts = splitIdentifierParts(raw);
    if (!parts.length) return fallback;
    if (/^\d/.test(parts[0]!)) {
        const rest = parts.map((part, index) => (index === 0 ? part.toLowerCase() : part[0]!.toUpperCase() + part.slice(1).toLowerCase()));
        return `${digitPrefix}${rest.join('')}`;
    }
    return parts
        .map((part, index) => (index === 0 ? part.toLowerCase() : part[0]!.toUpperCase() + part.slice(1).toLowerCase()))
        .join('');
};

export const toSnakeCase = (raw: string, fallback = 'field', digitPrefix = 'field_'): string => {
    const parts = splitIdentifierParts(raw).map((part) => part.toLowerCase());
    if (!parts.length) return fallback;
    const joined = parts.join('_');
    return /^\d/.test(joined) ? `${digitPrefix}${joined}` : joined;
};

export const createNameAllocator = (used: Set<string>, reserved?: ReadonlySet<string>) => {
    const nextSuffix = new Map<string, number>();
    return (base: string): string => {
        let name = base;
        if (used.has(name) || reserved?.has(name)) {
            let suffix = nextSuffix.get(base) ?? 2;
            do {
                name = `${base}${suffix++}`;
            } while (used.has(name) || reserved?.has(name));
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
    return !Number.isInteger(number) || Number.isSafeInteger(number) || original === decimalSignature(BigInt(number).toString());
};

const inferNumberKind = (literals: string[]): NumberKind => {
    if (literals.some((literal) => literal === '-0' || /[.eE]/.test(literal))) {
        return literals.every(floatPreservesNumber) ? 'float64' : 'decimal';
    }
    const integers = literals.map((literal) => BigInt(literal));
    const fits = (min: bigint, max: bigint) => integers.every((value) => value >= min && value <= max);
    if (fits(-2147483648n, 2147483647n)) return 'int32';
    if (fits(-9223372036854775808n, 9223372036854775807n)) return 'int64';
    if (fits(0n, 18446744073709551615n)) return 'uint64';
    return 'bigint';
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
    const indexPatterns = [
        /^\d+$/,
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        /^[a-z]{2,3}(?:[-_](?:[A-Z]{2}|\d{3}|[A-Za-z]{4,8}))+$/,
    ];
    if (indexPatterns.some((pattern) => keys.every((key) => pattern.test(key)))) return true;
    const suffixPattern = /^(?:[a-z][a-z0-9]*[-_])+\d+$/i;
    const suffixes = keys.filter((key) => suffixPattern.test(key)).length;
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
    const kinds = new Set(values.map((child) => (isObject(child) ? JSON.stringify(shapeOf(child)) : valueKind(child))));
    if (kinds.size === 1) score += valueKind(values[0]) === 'object' ? 4 : 3;
    else score -= kinds.size >= 3 ? 3 : 1;
    return score >= 3;
};

const needsMapForRecords = (nonEmpty: JsonObject[]): boolean => {
    return nonEmpty.length > 0 && nonEmpty.every((object) => {
        const namedKeys = Object.keys(object).filter((key) => /[\p{L}\p{N}]/u.test(key));
        return !namedKeys.length || mapLike(object, namedKeys);
    });
};

const nullableType = (type: SchemaType): SchemaType => {
    if (type.kind === 'any' || type.kind === 'nullable') return type;
    return { kind: 'nullable', inner: type };
};

export const unwrapNullable = (type: SchemaType): SchemaType => {
    return type.kind === 'nullable' ? type.inner : type;
};

export const inferJsonSchema = (input: unknown): InferredJsonSchema => {
    let nextSchemaId = 1;
    const slots = new Map<string, ObjectSchema>();
    const pending: ObjectSchema[] = [];
    const shapeCache = new WeakMap<JsonObject, Shape>();

    const shape = (value: JsonObject): Shape => {
        let result = shapeCache.get(value);
        if (!result) {
            result = shapeOf(value);
            shapeCache.set(value, result);
        }
        return result;
    };

    const appendSamples = (schema: ObjectSchema, objects: JsonObject[]): boolean => {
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
                if (!known) {
                    known = new Set();
                    schema.fieldKinds.set(key, known);
                }
                known.add(kind);
            });
            changed = true;
        }
        if (changed && !schema.queued) {
            schema.queued = true;
            pending.push(schema);
        }
        return changed;
    };

    const matchesAncestor = (schema: ObjectSchema, objects: JsonObject[], allowAdditionalKeys = true): boolean => {
        let exactKeys = false;
        for (const object of objects) {
            const { keys, kinds } = shape(object);
            if (!keys.length) return false;
            if (schema.keySets.has(JSON.stringify(keys))) {
                exactKeys = true;
            } else {
                if (!allowAdditionalKeys) return false;
                const extendsKnownKeys = Array.from(schema.keySets.values()).some((known) =>
                    known.length > 0 && known.every((key) => Object.hasOwn(object, key)),
                );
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

    const appendTaggedLeaves = (schema: ObjectSchema, recursiveKey: string, next: JsonObject[]) => {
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

    const appendRecursiveSamples = (schema: ObjectSchema, objects: JsonObject[], key: string, slot: string) => {
        const fieldSlot = `${schema.slot}/${JSON.stringify(key)}`;
        const arrayField = slot === `${fieldSlot}/[]`;
        let level = objects;
        while (appendSamples(schema, level) && (slot === fieldSlot || arrayField)) {
            const values = level.map((object) => object[key]).filter((value) => !isNull(value));
            if (arrayField && !values.every(Array.isArray)) break;
            const next = arrayField ? values.flat().filter((value) => !isNull(value)) : values;
            if (!next.every(isObject)) break;
            if (!matchesAncestor(schema, next, false)) {
                if (!arrayField) appendTaggedLeaves(schema, key, next);
                break;
            }
            if (needsMapForRecords(next)) break;
            level = next;
        }
    };

    const inferStruct = (objects: JsonObject[], preferred: string, slot: string, ancestors: ObjectSchema[]): SchemaType => {
        const ancestor = [...ancestors].reverse().find((schema) => matchesAncestor(schema, objects));
        if (ancestor) {
            appendRecursiveSamples(ancestor, objects, preferred, slot);
            return { kind: 'object', schema: ancestor };
        }
        let schema = slots.get(slot);
        if (!schema) {
            schema = {
                id: nextSchemaId++,
                preferredName: slot === '$' ? 'Root' : preferred,
                slot,
                ancestors,
                samples: [],
                seen: new WeakSet(),
                keySets: new Map(),
                fieldKinds: new Map(),
                fields: [],
                queued: false,
            };
            slots.set(slot, schema);
        }
        appendSamples(schema, objects);
        return { kind: 'object', schema };
    };

    const isKeyedTree = (groups: JsonObject[], parent: ObjectSchema | undefined, field: string, slot: string): boolean => {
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

    const infer = (values: unknown[], preferred: string, slot: string, ancestors: ObjectSchema[]): SchemaType => {
        const containers: ('array' | 'map')[] = [];
        let type: SchemaType;
        while (true) {
            const nonNull = values.filter((value) => !isNull(value));
            const kinds = new Set(nonNull.map(valueKind));
            if (!nonNull.length) {
                type = ANY_TYPE;
            } else if (kinds.size !== 1) {
                type = ANY_TYPE;
            } else if (kinds.has('number')) {
                type = { kind: 'number', numberKind: inferNumberKind(nonNull.map((value) => readNumberLiteral(value)!)) };
            } else if (kinds.has('string')) {
                type = STRING_TYPE;
            } else if (kinds.has('boolean')) {
                type = BOOLEAN_TYPE;
            } else if (kinds.has('array')) {
                values = (nonNull as unknown[][]).flat();
                containers.push('array');
                if (slot === '$') preferred = 'Item';
                slot += '/[]';
                continue;
            } else if (kinds.has('object')) {
                const objects = nonNull as JsonObject[];
                const nonEmpty = objects.filter((object) => Object.keys(object).length);
                if (needsMapForRecords(nonEmpty) || isKeyedTree(nonEmpty, ancestors.at(-1), preferred, slot)) {
                    values = objects.flatMap((object) => Object.values(object));
                    containers.push('map');
                    preferred += 'Value';
                    slot += '/{}';
                    continue;
                }
                type = inferStruct(objects, preferred, slot, ancestors);
            } else {
                type = ANY_TYPE;
            }
            if (nonNull.length !== values.length) type = nullableType(type);
            break;
        }
        for (let i = containers.length - 1; i >= 0; i--) {
            type = containers[i] === 'array' ? { kind: 'array', element: type } : { kind: 'map', value: type };
        }
        return type;
    };

    const root = infer([input], 'Root', '$', []);
    for (let index = 0; index < pending.length; index++) {
        const schema = pending[index]!;
        schema.queued = false;
        const samples = [...schema.samples];
        const fieldValues = new Map<string, unknown[]>();
        for (const sample of samples) {
            for (const [key, value] of Object.entries(sample)) {
                let values = fieldValues.get(key);
                if (!values) {
                    values = [];
                    fieldValues.set(key, values);
                }
                values.push(value);
            }
        }
        schema.fields = [...fieldValues].map(([key, values]) => {
            const optional = values.length < samples.length;
            const nullable = values.some(isNull);
            let type = infer(values, key, `${schema.slot}/${JSON.stringify(key)}`, [...schema.ancestors, schema]);
            if (nullable) type = nullableType(type);
            return { key, type, optional, nullable };
        });
    }

    const queue: SchemaType[] = [root];
    const reachable: ObjectSchema[] = [];
    const visited = new Set<ObjectSchema>();
    for (let index = 0; index < queue.length; index++) {
        let current = queue[index]!;
        while (current.kind === 'array' || current.kind === 'map' || current.kind === 'nullable') {
            current = current.kind === 'array' ? current.element : current.kind === 'map' ? current.value : current.inner;
        }
        if (current.kind === 'object' && !visited.has(current.schema)) {
            visited.add(current.schema);
            reachable.push(current.schema);
            for (const field of current.schema.fields) {
                queue.push(field.type);
            }
        }
    }

    return { root, schemas: reachable };
};

export const collectReferencedSchemas = (type: SchemaType): ObjectSchema[] => {
    const result: ObjectSchema[] = [];
    let current: SchemaType | undefined = type;
    while (current) {
        if (current.kind === 'array') current = current.element;
        else if (current.kind === 'map') current = current.value;
        else if (current.kind === 'nullable') current = current.inner;
        else {
            if (current.kind === 'object') result.push(current.schema);
            break;
        }
    }
    return result;
};

export const orderSchemasDependencyFirst = (schemas: ObjectSchema[]): ObjectSchema[] => {
    const ordered: ObjectSchema[] = [];
    const state = new Map<ObjectSchema, 'visiting' | 'done'>();

    for (const start of schemas) {
        if (state.has(start)) continue;
        const stack: Array<{ schema: ObjectSchema; fieldIndex: number }> = [{ schema: start, fieldIndex: 0 }];
        state.set(start, 'visiting');

        while (stack.length > 0) {
            const frame = stack[stack.length - 1]!;
            const field = frame.schema.fields[frame.fieldIndex++];
            if (!field) {
                state.set(frame.schema, 'done');
                ordered.push(frame.schema);
                stack.pop();
                continue;
            }
            for (const target of collectReferencedSchemas(field.type)) {
                if (!state.has(target)) {
                    state.set(target, 'visiting');
                    stack.push({ schema: target, fieldIndex: 0 });
                }
            }
        }
    }

    return ordered;
};
