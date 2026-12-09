const COMMON_INITIALISMS = new Map(
    [
        'ACL', 'API', 'ASCII', 'CPU', 'CSS', 'DNS', 'EOF', 'GUID', 'HTML', 'HTTP', 'HTTPS',
        'ID', 'IP', 'JSON', 'LHS', 'QPS', 'RAM', 'RHS', 'RPC', 'SLA', 'SMTP', 'SQL', 'SSH',
        'TCP', 'TLS', 'TTL', 'UDP', 'UI', 'UID', 'UUID', 'URI', 'URL', 'UTF8', 'VM', 'XML',
        'XMPP', 'XSRF', 'XSS',
    ].map((item) => [item.toLowerCase(), item] as const),
);

const RESERVED_TS_KEYWORDS = new Set([
    'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete',
    'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if',
    'import', 'in', 'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this',
    'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'as', 'implements',
    'interface', 'let', 'package', 'private', 'protected', 'public', 'static', 'yield',
    'any', 'boolean', 'constructor', 'declare', 'get', 'module', 'require', 'number',
    'set', 'string', 'symbol', 'type', 'from', 'of',
]);

const COMMON_FIELD_KEYS = new Set([
    'id', 'uid', 'uuid', 'name', 'title', 'type', 'status', 'code', 'message', 'msg',
    'data', 'meta', 'result', 'value', 'count', 'total', 'page', 'size', 'list', 'items',
    'detail', 'description', 'desc', 'content', 'label', 'key', 'path', 'url', 'uri',
    'ip', 'host', 'port', 'user', 'userid', 'username', 'email', 'phone', 'mobile',
    'age', 'gender', 'address', 'city', 'province', 'country', 'createdat', 'updatedat',
    'deletedat', 'starttime', 'endtime', 'success', 'error', 'enabled', 'disabled',
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const splitTypeNameParts = (str: string): string[] => {
    return str
        .replace(/[^a-zA-Z0-9]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .flatMap((part) => part.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) || []);
};

const toTypeScriptTypeName = (str: string): string => {
    const parts = splitTypeNameParts(str);
    if (parts.length === 0) return 'Value';

    const typeName = parts
        .map((part) => COMMON_INITIALISMS.get(part.toLowerCase()) || part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join('');

    return /^\d/.test(typeName) ? `Type${typeName}` : typeName;
};

const getMapValueTypeName = (key: string): string => `${toTypeScriptTypeName(key)}Value`;
const isNumericKey = (key: string): boolean => /^\d+$/.test(key);
const isUuidLikeKey = (key: string): boolean =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key);
const isLocaleLikeKey = (key: string): boolean =>
    /^[a-z]{2,3}(?:[-_](?:[A-Z]{2}|\d{3}|[A-Za-z]{4,8}))+$/.test(key);
const isDynamicSuffixKey = (key: string): boolean => /^(?:[a-z][a-z0-9]*[-_])+\d+$/i.test(key);
const normalizeKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');

const getObjectSignature = (value: Record<string, unknown>): string => {
    return Object.keys(value)
        .sort()
        .map((key) => {
            const childValue = value[key];
            if (Array.isArray(childValue)) return `${key}:array`;
            if (isPlainObject(childValue)) return `${key}:object`;
            if (childValue === null) return `${key}:null`;
            return `${key}:${typeof childValue}`;
        })
        .join('|');
};

const getValueKind = (value: unknown): string => {
    if (Array.isArray(value)) {
        const elements = value.filter((item) => item !== null && item !== undefined);
        if (elements.length === 0) return 'array:any';
        const elementKinds = [...new Set(elements.map(getValueKind))].sort();
        return `array:${elementKinds.join('|')}`;
    }
    if (isPlainObject(value)) return `object:${getObjectSignature(value)}`;
    if (value === null) return 'null';
    return typeof value;
};

const isMapLikeObject = (value: Record<string, unknown>): boolean => {
    const keys = Object.keys(value);
    if (keys.length === 0) return false;

    const nonNullValues = Object.values(value).filter((item) => item !== null && item !== undefined);
    if (nonNullValues.length === 0) return false;

    let score = 0;
    if (keys.length <= 2) score -= 1;
    else if (keys.length <= 4) score -= 2;
    else if (keys.length >= 8) score += 1;

    const numericKeyCount = keys.filter(isNumericKey).length;
    const uuidKeyCount = keys.filter(isUuidLikeKey).length;
    const localeKeyCount = keys.filter(isLocaleLikeKey).length;
    const dynamicSuffixKeyCount = keys.filter(isDynamicSuffixKey).length;
    const commonFieldKeyCount = keys.filter((key) => COMMON_FIELD_KEYS.has(normalizeKey(key))).length;

    if (numericKeyCount === keys.length) score += 4;
    else if (numericKeyCount >= 2 && numericKeyCount >= Math.ceil(keys.length / 2)) score += 3;

    if (uuidKeyCount === keys.length) score += 4;
    else if (uuidKeyCount >= 2 && uuidKeyCount >= Math.ceil(keys.length / 2)) score += 3;

    if (localeKeyCount === keys.length) score += 3;
    else if (localeKeyCount >= 2 && localeKeyCount >= Math.ceil(keys.length / 2)) score += 2;

    if (dynamicSuffixKeyCount >= 2 && dynamicSuffixKeyCount >= Math.ceil(keys.length / 2)) score += 2;
    if (commonFieldKeyCount >= Math.ceil(keys.length * 0.6)) score -= 3;

    const valueKinds = [...new Set(nonNullValues.map(getValueKind))];
    if (valueKinds.length === 1) {
        score += valueKinds[0].startsWith('object:') ? 4 : 3;
    } else if (valueKinds.length >= 3) {
        score -= 3;
    } else {
        score -= 1;
    }

    return score >= 3;
};

interface TsFieldSchema {
    samples: unknown[];
    presentCount: number;
}

interface TsInterfaceSchema {
    totalCount: number;
    fields: Map<string, TsFieldSchema>;
}

export const convertJsonToTypeScript = (obj: unknown): string => {
    const interfaceSchemas = new Map<string, TsInterfaceSchema>();
    const interfaceOrder: string[] = [];

    const ensureInterfaceSchema = (interfaceName: string): TsInterfaceSchema => {
        let schema = interfaceSchemas.get(interfaceName);
        if (!schema) {
            schema = { totalCount: 0, fields: new Map<string, TsFieldSchema>() };
            interfaceSchemas.set(interfaceName, schema);
            interfaceOrder.push(interfaceName);
        }
        return schema;
    };

    const collectMapValueSchemas = (values: unknown[], key: string) => {
        const nonNullValues = values.filter((value) => value !== null && value !== undefined);
        const mapValueTypeName = getMapValueTypeName(key);
        for (const value of nonNullValues) {
            if (Array.isArray(value)) collectArrayElementSchemas(value, mapValueTypeName);
            else if (isPlainObject(value)) collectObjectSchemas([value], mapValueTypeName);
        }
    };

    const collectStructSchema = (value: Record<string, unknown>, interfaceName: string) => {
        const schema = ensureInterfaceSchema(interfaceName);
        schema.totalCount += 1;

        for (const [key, fieldValue] of Object.entries(value)) {
            const fieldSchema = schema.fields.get(key) || { samples: [], presentCount: 0 };
            fieldSchema.samples.push(fieldValue);
            fieldSchema.presentCount += 1;
            schema.fields.set(key, fieldSchema);

            if (Array.isArray(fieldValue)) collectArrayElementSchemas(fieldValue, key);
            else if (isPlainObject(fieldValue)) collectObjectSchemas([fieldValue], key);
        }
    };

    const collectObjectSchemas = (objects: Record<string, unknown>[], key: string) => {
        const objectSamples = objects.filter(isPlainObject);
        if (objectSamples.length === 0) return;

        const nonEmptyObjects = objectSamples.filter((item) => Object.keys(item).length > 0);
        if (nonEmptyObjects.length > 0 && nonEmptyObjects.length === objectSamples.length && nonEmptyObjects.every(isMapLikeObject)) {
            collectMapValueSchemas(nonEmptyObjects.flatMap((item) => Object.values(item)), key);
            return;
        }

        const interfaceName = toTypeScriptTypeName(key);
        for (const objectValue of objectSamples) collectStructSchema(objectValue, interfaceName);
    };

    const collectArrayElementSchemas = (arrayValue: unknown[], key: string) => {
        for (const item of arrayValue) {
            if (isPlainObject(item)) collectObjectSchemas([item], key);
            else if (Array.isArray(item)) collectArrayElementSchemas(item, key);
        }
    };

    const inferPrimitiveType = (values: unknown[]): string => {
        const primitiveTypes = [
            ...new Set(
                values
                    .filter((value) => value !== null && value !== undefined)
                    .map((value) => typeof value)
                    .filter((type) => ['string', 'number', 'boolean'].includes(type)),
            ),
        ];
        if (primitiveTypes.length === 0) return 'any';
        const order = ['string', 'number', 'boolean'];
        primitiveTypes.sort((a, b) => order.indexOf(a) - order.indexOf(b));
        return primitiveTypes.join(' | ');
    };

    const inferArrayType = (arrays: unknown[][], key: string): string => {
        const elements = arrays.flat();
        if (elements.length === 0) return 'Array<any>';
        return `Array<${inferTypeScriptTypeFromSamples(elements, key)}>`;
    };

    const inferObjectTypeFromSamples = (objects: Record<string, unknown>[], key: string): string => {
        const objectSamples = objects.filter(isPlainObject);
        if (objectSamples.length === 0) return 'Record<string, any>';

        const nonEmptyObjects = objectSamples.filter((item) => Object.keys(item).length > 0);
        if (nonEmptyObjects.length > 0 && nonEmptyObjects.length === objectSamples.length && nonEmptyObjects.every(isMapLikeObject)) {
            const mapValueSamples = nonEmptyObjects.flatMap((item) => Object.values(item));
            if (mapValueSamples.length === 0) return 'Record<string, any>';
            return `Record<string, ${inferTypeScriptTypeFromSamples(mapValueSamples, getMapValueTypeName(key))}>`;
        }

        return toTypeScriptTypeName(key);
    };

    const inferTypeScriptTypeFromSamples = (samples: unknown[], key: string): string => {
        const definedSamples = samples.filter((value) => value !== undefined);
        if (definedSamples.length === 0) return 'any';

        const unionMembers: string[] = [];
        const objectSamples = definedSamples.filter(isPlainObject);
        const arraySamples = definedSamples.filter(Array.isArray);
        const primitiveSamples = definedSamples.filter((value) => value !== null && !Array.isArray(value) && !isPlainObject(value));
        const hasNull = definedSamples.some((value) => value === null);

        if (objectSamples.length > 0) unionMembers.push(inferObjectTypeFromSamples(objectSamples, key));
        if (arraySamples.length > 0) unionMembers.push(inferArrayType(arraySamples, key));
        if (primitiveSamples.length > 0) unionMembers.push(inferPrimitiveType(primitiveSamples));
        if (hasNull) unionMembers.push('null');

        const uniqueMembers = [...new Set(unionMembers)];
        return uniqueMembers.length > 0 ? uniqueMembers.join(' | ') : 'any';
    };

    const formatPropertyName = (key: string): string => {
        if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) && !RESERVED_TS_KEYWORDS.has(key)) {
            return key;
        }
        return JSON.stringify(key);
    };

    const buildInterfaceDefinition = (interfaceName: string, schema: TsInterfaceSchema, shouldExport: boolean): string => {
        const lines: string[] = [`${shouldExport ? 'export ' : ''}interface ${interfaceName} {`];
        for (const [key, fieldSchema] of schema.fields.entries()) {
            const optional = fieldSchema.presentCount < schema.totalCount;
            lines.push(`  ${formatPropertyName(key)}${optional ? '?' : ''}: ${inferTypeScriptTypeFromSamples(fieldSchema.samples, key)};`);
        }
        lines.push('}');
        return lines.join('\n');
    };

    const buildInterfaceDefinitions = (exportedRootName?: string): string => {
        return interfaceOrder
            .map((name) => buildInterfaceDefinition(name, interfaceSchemas.get(name)!, name === exportedRootName))
            .join('\n\n');
    };

    if (Array.isArray(obj)) {
        collectArrayElementSchemas(obj, 'Item');
        const rootType = inferArrayType([obj], 'Item');
        const interfaces = buildInterfaceDefinitions();
        return `${interfaces ? `${interfaces}\n\n` : ''}export type Root = ${rootType};`.trim();
    }

    if (isPlainObject(obj)) {
        collectObjectSchemas([obj], 'Root');
        const rootType = inferObjectTypeFromSamples([obj], 'Root');
        if (rootType === 'Root') {
            return buildInterfaceDefinitions('Root').trim();
        }
        const interfaces = buildInterfaceDefinitions();
        return `${interfaces ? `${interfaces}\n\n` : ''}export type Root = ${rootType};`.trim();
    }

    return `export type Root = ${inferTypeScriptTypeFromSamples([obj], 'Root')};`;
};
