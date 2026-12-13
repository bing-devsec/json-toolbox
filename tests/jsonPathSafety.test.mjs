import assert from 'node:assert/strict';
import test from 'node:test';

import { bundleModule } from '../scripts/compare-json-repair.mjs';

const { getValueByPathParts, isValidJsonPath, parsePathToParts } = await bundleModule('src/components/utils/sort/jsonPath.ts');
const { resolveFieldSortTargets } = await bundleModule('src/components/utils/sort/jsonSortScope.ts');
const { sortJsonByField } = await bundleModule('src/components/utils/sort/jsonSort.ts');

const readPath = (obj, path) => (!path || !obj ? obj : !isValidJsonPath(path) ? null : getValueByPathParts(obj, parsePathToParts(path)));

test('indexed paths preserve falsy values at root and nested locations', () => {
    for (const value of [0, false, '', null]) {
        assert.equal(readPath([value], '[0]'), value);
        assert.equal(readPath({ a: [value] }, 'a[0]'), value);
        assert.equal(readPath({ a: [value] }, 'a[*]'), value);
    }
    assert.equal(readPath([], '[10]'), null);
    const values = [{ v: [1] }, { v: [0] }, { v: [-1] }];
    assert.deepEqual(sortJsonByField(values, 'v[0]').map((x) => x.v[0]), [-1, 0, 1]);
});

test('own prototype-named fields remain readable and sortable as ordinary JSON', () => {
    const data = JSON.parse('{"__proto__":{"prototype":{"constructor":0}},"constructor":{"prototype":false}}');
    assert.equal(readPath(data, '__proto__.prototype.constructor'), 0);
    assert.equal(readPath(data, 'constructor.prototype'), false);
    const wrapped = JSON.parse('[{"__proto__":{"rank":2}},{"__proto__":{"rank":1}}]');
    const sorted = sortJsonByField(wrapped, '__proto__.rank');
    assert.equal(Object.getPrototypeOf(sorted[0]), Object.prototype);
    assert.equal(sorted[0].__proto__.rank, 1);
    assert.equal(sorted[1].__proto__.rank, 2);
});

test('inherited paths are never read or resolved as sort targets', () => {
    const inherited = { secret: { value: 1 }, list: [1], rows: [{ id: 2 }, { id: 1 }] };
    const data = Object.create(inherited);
    assert.equal(readPath(data, 'secret.value'), null);
    assert.deepEqual([...resolveFieldSortTargets(data, 'rows')], []);
    assert.deepEqual(inherited, { secret: { value: 1 }, list: [1], rows: [{ id: 2 }, { id: 1 }] });
    assert.equal(Object.prototype.polluted, undefined);
    const array = new Array(1);
    Object.setPrototypeOf(array, { 0: { value: 1 } });
    assert.equal(readPath(array, '[0].value'), null);
    assert.deepEqual([...resolveFieldSortTargets(array, '[0]')], []);
});

test('consecutive named and root indexes read the selected level without leaking siblings', () => {
    const data = { a: [[0, false], ['', 7]] };
    assert.equal(readPath(data, 'a[0][1]'), false);
    assert.equal(readPath(data, 'a[1][0]'), '');

    const rootMatrix = [[{ id: 'a' }, { id: 'b' }], [{ id: 'c' }, { id: 'd' }]];
    assert.equal(readPath(rootMatrix, '[0][1].id'), 'b');

    const nested = { a: [[{ items: ['first'] }, { items: ['target'] }], [{ items: ['other'] }]] };
    assert.deepEqual(readPath(nested, 'a[0][1].items'), ['target']);
});

test('malformed paths cannot be partially parsed into a different target', () => {
    const data = { users: [{ id: 2 }, { id: 1 }] };
    for (const path of ['users[abc]', 'users[0', 'users..', '.users', 'users[]', 'users[-1]', 'users[0]suffix']) {
        assert.throws(() => parsePathToParts(path), /Invalid JSON path/);
        assert.equal(readPath(data, path), null, path);
        assert.deepEqual([...resolveFieldSortTargets(data, path)], [], path);
    }
    assert.deepEqual(data, { users: [{ id: 2 }, { id: 1 }] });
});

test('array steps reject object containers instead of skipping the index', () => {
    const data = { record: { items: [{ id: 2 }, { id: 1 }] } };
    for (const path of ['record[0].items', 'record[0][1].items', 'record[*].items', '[0].record.items']) {
        assert.equal(readPath(data, path), null, path);
        assert.deepEqual([...resolveFieldSortTargets(data, path)], [], path);
    }
    assert.deepEqual(data, { record: { items: [{ id: 2 }, { id: 1 }] } });
});
