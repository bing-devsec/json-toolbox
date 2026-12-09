import {
    createNameAllocator,
    inferJsonSchema,
    orderSchemasDependencyFirst,
    toPascalCase,
    toSnakeCase,
    type ObjectSchema,
    type SchemaType,
} from './jsonSchema';

const PYTHON_KEYWORDS = new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
    'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in',
    'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

const PYTHON_RESERVED_CLASS_NAMES = new Set([
    ...PYTHON_KEYWORDS,
    'Any', 'Decimal', 'dataclass', 'field', 'list', 'dict', 'str', 'int', 'float', 'bool',
    'object', 'type', 'tuple', 'set', 'Root',
]);

const PYTHON_RESERVED_FIELD_NAMES = new Set([
    ...PYTHON_KEYWORDS,
    'field',
    'dataclass',
    'Any',
    'Decimal',
]);

const escapePythonString = (value: string): string => {
    const normalized = value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
    let result = '';
    for (const char of normalized) {
        const code = char.codePointAt(0)!;
        if (char === '\\') result += '\\\\';
        else if (char === '"') result += '\\"';
        else if (char === '\n') result += '\\n';
        else if (char === '\r') result += '\\r';
        else if (char === '\t') result += '\\t';
        else if (char === '\b') result += '\\b';
        else if (char === '\f') result += '\\f';
        else if (code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029) {
            result += `\\u${code.toString(16).padStart(4, '0')}`;
        } else {
            result += char;
        }
    }
    return result;
};

const toPythonFieldBaseName = (key: string): string => {
    const base = toSnakeCase(key, 'field_value', 'field_');
    return PYTHON_RESERVED_FIELD_NAMES.has(base) ? `${base}_` : base;
};

export const convertJsonToPython = (input: unknown): string => {
    const { root, schemas } = inferJsonSchema(input);

    const rootSchema = root.kind === 'object' ? root.schema : undefined;
    const orderedSchemas = orderSchemasDependencyFirst(schemas);

    const usedClassNames = new Set<string>(['Root']);
    const allocateClassName = createNameAllocator(usedClassNames, PYTHON_RESERVED_CLASS_NAMES);
    const classNames = new Map<ObjectSchema, string>();

    for (const schema of schemas) {
        if (schema === rootSchema) {
            classNames.set(schema, 'Root');
        } else {
            classNames.set(schema, allocateClassName(toPascalCase(schema.preferredName, 'Item', 'Type')));
        }
    }

    let usesDataclass = orderedSchemas.length > 0;
    let usesFieldHelper = false;
    let usesAny = false;
    let usesDecimal = false;

    const renderType = (type: SchemaType): string => {
        const layers: Array<'array' | 'map' | 'nullable'> = [];
        let current = type;
        while (current.kind === 'array' || current.kind === 'map' || current.kind === 'nullable') {
            layers.push(current.kind);
            current = current.kind === 'array' ? current.element : current.kind === 'map' ? current.value : current.inner;
        }

        let inner: string;
        switch (current.kind) {
            case 'string':
                inner = 'str';
                break;
            case 'boolean':
                inner = 'bool';
                break;
            case 'number':
                if (current.numberKind === 'decimal') {
                    usesDecimal = true;
                    inner = 'Decimal';
                } else if (current.numberKind === 'float64') {
                    inner = 'float';
                } else {
                    inner = 'int';
                }
                break;
            case 'object':
                inner = classNames.get(current.schema)!;
                break;
            default:
                usesAny = true;
                inner = 'Any';
                break;
        }

        for (let i = layers.length - 1; i >= 0; i--) {
            const layer = layers[i]!;
            if (layer === 'array') {
                inner = `list[${inner}]`;
            } else if (layer === 'map') {
                inner = `dict[str, ${inner}]`;
            } else if (inner !== 'Any' && !inner.endsWith(' | None')) {
                inner = `${inner} | None`;
            }
        }
        return inner;
    };

    const classBlocks = orderedSchemas.map((schema) => {
        const className = classNames.get(schema)!;
        const allocateFieldName = createNameAllocator(new Set<string>(), PYTHON_RESERVED_FIELD_NAMES);

        const resolvedFields = schema.fields.map((field) => {
            const fieldName = allocateFieldName(toPythonFieldBaseName(field.key));
            let renderedType = renderType(field.type);
            if (field.optional && renderedType !== 'Any' && !renderedType.endsWith(' | None')) {
                renderedType = `${renderedType} | None`;
            }
            const needsKeyMetadata = field.key !== fieldName;
            if (needsKeyMetadata) {
                usesFieldHelper = true;
            }
            return {
                key: field.key,
                fieldName,
                renderedType,
                optional: field.optional,
                needsKeyMetadata,
            };
        });

        const requiredFields = resolvedFields.filter((item) => !item.optional);
        const optionalFields = resolvedFields.filter((item) => item.optional);
        const sortedFields = [...requiredFields, ...optionalFields];

        if (sortedFields.length === 0) {
            return `@dataclass\nclass ${className}:\n    pass`;
        }

        const lines = ['@dataclass', `class ${className}:`];
        for (const item of sortedFields) {
            const keyLiteral = `"${escapePythonString(item.key)}"`;
            if (item.optional) {
                if (item.needsKeyMetadata) {
                    lines.push(`    ${item.fieldName}: ${item.renderedType} = field(default=None, metadata={"json_key": ${keyLiteral}})`);
                } else {
                    lines.push(`    ${item.fieldName}: ${item.renderedType} = None`);
                }
            } else if (item.needsKeyMetadata) {
                lines.push(`    ${item.fieldName}: ${item.renderedType} = field(metadata={"json_key": ${keyLiteral}})`);
            } else {
                lines.push(`    ${item.fieldName}: ${item.renderedType}`);
            }
        }
        return lines.join('\n');
    });

    const rootAlias = root.kind === 'object' ? null : `Root = ${renderType(root)}`;

    const imports: string[] = ['from __future__ import annotations'];
    const extraImports: string[] = [];
    if (usesDataclass) {
        extraImports.push(usesFieldHelper ? 'from dataclasses import dataclass, field' : 'from dataclasses import dataclass');
    }
    if (usesDecimal) {
        extraImports.push('from decimal import Decimal');
    }
    if (usesAny) {
        extraImports.push('from typing import Any');
    }

    const header = extraImports.length > 0 ? `${imports.join('\n')}\n\n${extraImports.join('\n')}` : imports[0]!;
    const sections = [header, ...classBlocks];
    if (rootAlias) {
        sections.push(rootAlias);
    }

    return sections.join('\n\n');
};
