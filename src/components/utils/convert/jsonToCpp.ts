import {
    createNameAllocator,
    inferJsonSchema,
    orderSchemasDependencyFirst,
    toPascalCase,
    toSnakeCase,
    type ObjectSchema,
    type SchemaType,
} from './jsonSchema';

const CPP_KEYWORDS = new Set([
    'alignas', 'alignof', 'and', 'and_eq', 'asm', 'auto', 'bitand', 'bitor', 'bool', 'break',
    'case', 'catch', 'char', 'char8_t', 'char16_t', 'char32_t', 'class', 'compl', 'concept', 'const',
    'consteval', 'constexpr', 'constinit', 'const_cast', 'continue', 'co_await', 'co_return', 'co_yield',
    'decltype', 'default', 'delete', 'do', 'double', 'dynamic_cast', 'else', 'enum', 'explicit',
    'export', 'extern', 'false', 'float', 'for', 'friend', 'goto', 'if', 'inline', 'int', 'long',
    'mutable', 'namespace', 'new', 'noexcept', 'not', 'not_eq', 'nullptr', 'operator', 'or', 'or_eq',
    'private', 'protected', 'public', 'register', 'reinterpret_cast', 'requires', 'return', 'short',
    'signed', 'sizeof', 'static', 'static_assert', 'static_cast', 'struct', 'switch', 'template',
    'this', 'thread_local', 'throw', 'true', 'try', 'typedef', 'typeid', 'typename', 'union',
    'unsigned', 'using', 'virtual', 'void', 'volatile', 'wchar_t', 'while', 'xor', 'xor_eq',
]);

const CPP_RESERVED_IDENTIFIERS = new Set([
    ...CPP_KEYWORDS,
    'std', 'int32_t', 'int64_t', 'uint64_t', 'size_t', 'NULL', 'EOF',
    'string', 'vector', 'unordered_map', 'optional', 'unique_ptr', 'any',
]);

const CPP_RESERVED_STRUCT_NAMES = new Set([
    ...CPP_RESERVED_IDENTIFIERS,
    'Root',
]);

const escapeCppSingleLineCommentKey = (key: string): string => {
    return JSON.stringify(key.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'))
        .replace(/[\u2028\u2029\u0085]/g, (char) => `\\u${char.codePointAt(0)!.toString(16).padStart(4, '0')}`);
};

const toCppFieldBaseName = (key: string): string => {
    let base = toSnakeCase(key, 'field', 'field_');
    if (CPP_RESERVED_IDENTIFIERS.has(base)) {
        base = `${base}_`;
    }
    return base;
};

export const convertJsonToCpp = (input: unknown): string => {
    const { root, schemas } = inferJsonSchema(input);

    const rootSchema = root.kind === 'object' ? root.schema : undefined;
    const orderedSchemas = orderSchemasDependencyFirst(schemas);

    const usedStructNames = new Set<string>(['Root']);
    const allocateStructName = createNameAllocator(usedStructNames, CPP_RESERVED_STRUCT_NAMES);
    const structNames = new Map<ObjectSchema, string>();
    const orderIndex = new Map<ObjectSchema, number>();

    orderedSchemas.forEach((schema, index) => {
        orderIndex.set(schema, index);
    });

    for (const schema of schemas) {
        if (schema === rootSchema) {
            structNames.set(schema, 'Root');
        } else {
            structNames.set(schema, allocateStructName(toPascalCase(schema.preferredName, 'Item', 'Type')));
        }
    }

    const headers = new Set<string>();
    const forwardDeclared = new Set<ObjectSchema>();

    const renderType = (
        type: SchemaType,
        currentStructIndex: number,
        isFieldOptional: boolean,
    ): { cppType: string; isScalarPrimitive: boolean; hasExactNumericComment: boolean } => {
        const layers: Array<'array' | 'map' | 'nullable'> = [];
        let current = type;
        while (current.kind === 'array' || current.kind === 'map' || current.kind === 'nullable') {
            layers.push(current.kind);
            current = current.kind === 'array' ? current.element : current.kind === 'map' ? current.value : current.inner;
        }

        if (isFieldOptional && layers[0] !== 'nullable') {
            layers.unshift('nullable');
        }

        let inner: string;
        let isPointer = false;
        let isAny = false;
        let isScalar = false;
        let hasExactNumericComment = false;

        switch (current.kind) {
            case 'string':
                headers.add('<string>');
                inner = 'std::string';
                break;
            case 'boolean':
                inner = 'bool';
                isScalar = true;
                break;
            case 'number':
                switch (current.numberKind) {
                    case 'int32':
                        headers.add('<cstdint>');
                        inner = 'int32_t';
                        isScalar = true;
                        break;
                    case 'int64':
                        headers.add('<cstdint>');
                        inner = 'int64_t';
                        isScalar = true;
                        break;
                    case 'uint64':
                        headers.add('<cstdint>');
                        inner = 'uint64_t';
                        isScalar = true;
                        break;
                    case 'float64':
                        inner = 'double';
                        isScalar = true;
                        break;
                    case 'bigint':
                    case 'decimal':
                        headers.add('<string>');
                        inner = 'std::string';
                        hasExactNumericComment = true;
                        break;
                }
                break;
            case 'object': {
                const target = current.schema;
                const targetName = structNames.get(target)!;
                const targetIndex = orderIndex.get(target)!;
                const isIncomplete = currentStructIndex >= 0 && targetIndex >= currentStructIndex;
                if (isIncomplete && targetIndex > currentStructIndex) {
                    forwardDeclared.add(target);
                }

                // In C++17, direct value, std::optional<T>, and std::unordered_map<std::string, T>
                // require a complete T, whereas std::vector<T> allows an incomplete T.
                let nearestContainer: 'array' | 'map' | undefined;
                let hasNullableInsideNearestContainer = false;
                for (let i = layers.length - 1; i >= 0; i--) {
                    const layer = layers[i]!;
                    if (layer === 'nullable') {
                        hasNullableInsideNearestContainer = true;
                        continue;
                    }
                    nearestContainer = layer;
                    break;
                }

                const needsUniquePtr = isIncomplete && (
                    nearestContainer !== 'array' || hasNullableInsideNearestContainer
                );

                if (needsUniquePtr) {
                    headers.add('<memory>');
                    inner = `std::unique_ptr<${targetName}>`;
                    isPointer = true;
                } else {
                    inner = targetName;
                }
                break;
            }
            default:
                headers.add('<any>');
                inner = 'std::any';
                isAny = true;
                break;
        }

        let innerWrappedAsOptional = false;
        for (let i = layers.length - 1; i >= 0; i--) {
            const layer = layers[i]!;
            if (layer === 'array') {
                headers.add('<vector>');
                inner = `std::vector<${inner}>`;
                isPointer = false;
                isAny = false;
                isScalar = false;
                innerWrappedAsOptional = false;
            } else if (layer === 'map') {
                headers.add('<unordered_map>');
                headers.add('<string>');
                inner = `std::unordered_map<std::string, ${inner}>`;
                isPointer = false;
                isAny = false;
                isScalar = false;
                innerWrappedAsOptional = false;
            } else if (!isPointer && !isAny && !innerWrappedAsOptional) {
                headers.add('<optional>');
                inner = `std::optional<${inner}>`;
                isScalar = false;
                innerWrappedAsOptional = true;
            }
        }

        return { cppType: inner, isScalarPrimitive: isScalar, hasExactNumericComment };
    };

    const structBlocks = orderedSchemas.map((schema, index) => {
        const structName = structNames.get(schema)!;
        const fieldReserved = new Set<string>([...CPP_RESERVED_IDENTIFIERS, structName, ...structNames.values()]);
        const allocateFieldName = createNameAllocator(new Set<string>(), fieldReserved);

        const lines = [`struct ${structName} {`];
        for (const field of schema.fields) {
            const fieldName = allocateFieldName(toCppFieldBaseName(field.key));
            const { cppType, isScalarPrimitive, hasExactNumericComment } = renderType(field.type, index, field.optional);
            const initializer = isScalarPrimitive ? '{}' : '';

            const comments: string[] = [];
            if (field.key !== fieldName) {
                comments.push(`json: ${escapeCppSingleLineCommentKey(field.key)}`);
            }
            if (hasExactNumericComment) {
                comments.push('exact numeric literal');
            }
            const commentSuffix = comments.length > 0 ? ` // ${comments.join('; ')}` : '';
            lines.push(`    ${cppType} ${fieldName}${initializer};${commentSuffix}`);
        }
        lines.push('};');
        return lines.join('\n');
    });

    const rootAlias = root.kind === 'object' ? null : `using Root = ${renderType(root, -1, false).cppType};`;

    const sections: string[] = [];
    const sortedHeaders = [...headers].sort((a, b) => a.localeCompare(b));
    if (sortedHeaders.length > 0) {
        sections.push(sortedHeaders.map((header) => `#include ${header}`).join('\n'));
    }

    if (forwardDeclared.size > 0) {
        const forwardLines = orderedSchemas
            .filter((schema) => forwardDeclared.has(schema))
            .map((schema) => `struct ${structNames.get(schema)!};`);
        if (forwardLines.length > 0) {
            sections.push(forwardLines.join('\n'));
        }
    }

    sections.push(...structBlocks);
    if (rootAlias) {
        sections.push(rootAlias);
    }

    return sections.join('\n\n');
};
