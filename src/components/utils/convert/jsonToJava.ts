import {
    createNameAllocator,
    inferJsonSchema,
    toCamelCase,
    toPascalCase,
    type ObjectSchema,
    type SchemaType,
} from './jsonSchema';

const JAVA_KEYWORDS = new Set([
    'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
    'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'false', 'final', 'finally',
    'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long',
    'native', 'new', 'null', 'package', 'private', 'protected', 'public', 'record', 'return',
    'sealed', 'permits', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this',
    'throw', 'throws', 'transient', 'true', 'try', 'var', 'void', 'volatile', 'while', 'yield', '_',
]);

const JAVA_RESERVED_TYPE_NAMES = new Set([
    ...JAVA_KEYWORDS,
    'Object', 'String', 'Integer', 'Long', 'Double', 'Float', 'Boolean', 'Byte', 'Short', 'Character',
    'List', 'Map', 'Set', 'Collection', 'BigInteger', 'BigDecimal', 'JsonProperty', 'Override',
]);

const escapeJavaString = (value: string): string => {
    const normalized = value.replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
    let result = '';
    for (const char of normalized) {
        const code = char.codePointAt(0)!;
        if (char === '\\') result += '\\\\';
        else if (char === '"') result += '\\"';
        else if (char === '\b') result += '\\b';
        else if (char === '\f') result += '\\f';
        else if (char === '\n') result += '\\n';
        else if (char === '\r') result += '\\r';
        else if (char === '\t') result += '\\t';
        else if (code < 0x20 || code === 0x7f || code === 0x2028 || code === 0x2029 || code === 0xfeff || /\p{Cf}/u.test(char)) {
            if (code <= 0xffff) {
                result += `\\u${code.toString(16).padStart(4, '0')}`;
            } else {
                const offset = code - 0x10000;
                const high = 0xd800 + (offset >> 10);
                const low = 0xdc00 + (offset & 0x3ff);
                result += `\\u${high.toString(16).padStart(4, '0')}\\u${low.toString(16).padStart(4, '0')}`;
            }
        } else {
            result += char;
        }
    }
    return result;
};

const toJavaFieldBaseName = (key: string): string => {
    let base = toCamelCase(key, 'field', 'field');
    if (JAVA_KEYWORDS.has(base) || base === 'class') {
        base = `${base}Value`;
    }
    return base;
};

const toAccessorSuffix = (fieldName: string): string => {
    return fieldName.charAt(0).toUpperCase() + fieldName.slice(1);
};

export const convertJsonToJava = (input: unknown): string => {
    const { root, schemas } = inferJsonSchema(input);

    const rootSchema = root.kind === 'object' ? root.schema : undefined;
    const primarySchema = rootSchema ?? schemas[0];

    const usedClassNames = new Set<string>(rootSchema ? ['Root'] : ['Root']);
    const allocateClassName = createNameAllocator(usedClassNames, JAVA_RESERVED_TYPE_NAMES);
    const classNames = new Map<ObjectSchema, string>();

    for (const schema of schemas) {
        if (schema === rootSchema) {
            classNames.set(schema, 'Root');
        } else {
            classNames.set(schema, allocateClassName(toPascalCase(schema.preferredName, 'Item', 'Type')));
        }
    }

    const imports = new Set<string>();

    const renderType = (type: SchemaType, boxed: boolean): string => {
        const layers: Array<'array' | 'map'> = [];
        let forceBoxed = boxed;
        let current = type;

        while (true) {
            if (current.kind === 'nullable') {
                forceBoxed = true;
                current = current.inner;
            } else if (current.kind === 'array') {
                layers.push('array');
                imports.add('java.util.List');
                forceBoxed = true;
                current = current.element;
            } else if (current.kind === 'map') {
                layers.push('map');
                imports.add('java.util.Map');
                forceBoxed = true;
                current = current.value;
            } else {
                break;
            }
        }

        let inner: string;
        switch (current.kind) {
            case 'string':
                inner = 'String';
                break;
            case 'boolean':
                inner = forceBoxed ? 'Boolean' : 'boolean';
                break;
            case 'number':
                switch (current.numberKind) {
                    case 'int32':
                        inner = forceBoxed ? 'Integer' : 'int';
                        break;
                    case 'int64':
                        inner = forceBoxed ? 'Long' : 'long';
                        break;
                    case 'uint64':
                    case 'bigint':
                        imports.add('java.math.BigInteger');
                        inner = 'BigInteger';
                        break;
                    case 'float64':
                        inner = forceBoxed ? 'Double' : 'double';
                        break;
                    case 'decimal':
                        imports.add('java.math.BigDecimal');
                        inner = 'BigDecimal';
                        break;
                }
                break;
            case 'object':
                inner = classNames.get(current.schema)!;
                break;
            default:
                inner = 'Object';
                break;
        }

        for (let i = layers.length - 1; i >= 0; i--) {
            inner = layers[i] === 'array' ? `List<${inner}>` : `Map<String, ${inner}>`;
        }
        return inner;
    };

    const renderClass = (
        schema: ObjectSchema,
        indentLevel: number,
        isStatic: boolean,
        nestedBodies: string[],
    ): string => {
        const indent = '    '.repeat(indentLevel);
        const memberIndent = '    '.repeat(indentLevel + 1);
        const className = classNames.get(schema)!;

        const allocateFieldName = createNameAllocator(new Set<string>(), JAVA_KEYWORDS);
        const resolvedFields = schema.fields.map((field) => {
            let fieldName = allocateFieldName(toJavaFieldBaseName(field.key));
            if (fieldName === 'class') {
                fieldName = allocateFieldName('classValue');
            }
            const fieldType = renderType(field.type, field.optional || field.nullable);
            const needsAnnotation = field.key !== fieldName;
            if (needsAnnotation) {
                imports.add('com.fasterxml.jackson.annotation.JsonProperty');
            }
            return {
                key: field.key,
                fieldName,
                fieldType,
                needsAnnotation,
                accessor: toAccessorSuffix(fieldName),
            };
        });

        const bodyParts: string[] = [];
        const fieldLines: string[] = [];
        for (const field of resolvedFields) {
            if (field.needsAnnotation) {
                fieldLines.push(`${memberIndent}@JsonProperty("${escapeJavaString(field.key)}")`);
            }
            fieldLines.push(`${memberIndent}private ${field.fieldType} ${field.fieldName};`);
        }
        if (fieldLines.length > 0) {
            bodyParts.push(fieldLines.join('\n'));
        }

        for (const field of resolvedFields) {
            bodyParts.push(
                `${memberIndent}public ${field.fieldType} get${field.accessor}() {\n`
                + `${memberIndent}    return this.${field.fieldName};\n`
                + `${memberIndent}}`,
            );
            bodyParts.push(
                `${memberIndent}public void set${field.accessor}(${field.fieldType} ${field.fieldName}) {\n`
                + `${memberIndent}    this.${field.fieldName} = ${field.fieldName};\n`
                + `${memberIndent}}`,
            );
        }

        for (const nestedBody of nestedBodies) {
            bodyParts.push(nestedBody);
        }

        const header = `${indent}public ${isStatic ? 'static ' : ''}class ${className} {`;
        if (bodyParts.length === 0) {
            return `${header}\n${indent}}`;
        }
        return `${header}\n${bodyParts.join('\n\n')}\n${indent}}`;
    };

    const rootTypeComment = root.kind === 'object' ? null : `// Root JSON type: ${renderType(root, true)}`;

    const nestedBodies = primarySchema
        ? schemas
            .filter((schema) => schema !== primarySchema)
            .map((schema) => renderClass(schema, 1, true, []))
        : [];

    const primaryClassCode = primarySchema ? renderClass(primarySchema, 0, false, nestedBodies) : null;

    const sortedImports = [...imports].sort((a, b) => a.localeCompare(b));
    const sections: string[] = [];
    if (sortedImports.length > 0) {
        sections.push(sortedImports.map((item) => `import ${item};`).join('\n'));
    }

    if (primaryClassCode) {
        if (rootTypeComment) {
            sections.push(`${rootTypeComment}\n\n${primaryClassCode}`);
        } else {
            sections.push(primaryClassCode);
        }
    } else if (rootTypeComment) {
        sections.push(rootTypeComment);
    }

    return sections.join('\n\n');
};
