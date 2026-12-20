import assert from 'node:assert/strict';
import test from 'node:test';

import { bundleModule } from '../../scripts/benchmarks/compare-json-repair.mjs';

const { detectIllegalEscapes, detectInconsistentEscapeLevels } = await bundleModule('src/utils/structure/jsonStructure.ts');
const jsonCheck = source => detectIllegalEscapes(source, 'json');

const comments = [
    String.raw`// C:\work\demo \q \uZZZZ \xGG " '` + '\n',
    String.raw`/* C:\work\demo \q \uZZZZ \xGG " ' */`,
    String.raw`# C:\work\demo \q \uZZZZ \xGG " '` + '\n',
];
for (const [index, comment] of comments.entries()) {
    test(`JSON document checking ignores escapes in comment style ${index}`, () => {
        for (const source of [comment+'{"id":1}', '{"id":1}'+comment, '{'+comment+'"id":1}']) {
            assert.deepEqual(jsonCheck(source), {hasIllegal:false,details:[]});
        }
    });
    test(`real invalid strings following comment style ${index} are still rejected`, () => {
        const source = comment+String.raw`{"bad":"\q","ok":"\\q"}`;
        assert.deepEqual(jsonCheck(source), {hasIllegal:true,details:[String.raw`非法转义序列: \q`]});
    });
}
test('comment-like content inside real strings cannot hide illegal escapes', () => {
    for (const source of [
        String.raw`{"text":"http://host/\q"}`,
        String.raw`{"text":"/* \q */"}`,
        String.raw`{"text":"# \q"}`,
        String.raw`{"text":"say \"//\q\" end"}`,
        String.raw`{'text':'http://host/\q'}`,
        String.raw`{"text":"\u12"}`,
        String.raw`{"text":"\xG1"}`,
    ]) assert.equal(jsonCheck(source).hasIllegal,true,source);
});
test('valid escaped backslashes, quotes, URLs and comment markers remain ordinary data', () => {
    for (const text of [
        'C:\\work\\demo', 'http://host/\\q', '/* \\uZZZZ */', '# \\xGG',
        'say "// \\q" end', "single ' and double \" quotes", '\\\\server\\share\\',
    ]) assert.deepEqual(jsonCheck(JSON.stringify({text})), {hasIllegal:false,details:[]});
});
test('backslash parity is respected within quoted JSON strings', () => {
    for (let count=0;count<=7;count++) {
        const source='{"text":"'+'\\'.repeat(count)+'q"}';
        assert.equal(jsonCheck(source).hasIllegal,count%2===1,source);
    }
});
test('string-content checking retains its original scope and rejection policy', () => {
    for (const source of [String.raw`http://host/\q`,String.raw`/* \q */`,String.raw`# \q`]) {
        assert.equal(detectIllegalEscapes(source).hasIllegal,true);
        assert.deepEqual(detectIllegalEscapes(source,'text'),detectIllegalEscapes(source));
    }
    assert.equal(jsonCheck(String.raw`{text:'don\'t'}`).hasIllegal,true,'this change does not broaden other escape policies');
});
test('the checker retains existing JSON5 line-continuation handling', () => {
    for (const quote of ['"',"'"]) for (const newline of ['\n','\r\n','\u2028','\u2029']) {
        const source='{text:'+quote+'first\\'+newline+'second'+quote+'}';
        assert.equal(detectIllegalEscapes(source).hasIllegal,false);
        assert.equal(jsonCheck(source).hasIllegal,false);
    }
});

test('failFast returns on the first illegal escape while preserving default full-detail mode', () => {
    const multiJson = String.raw`{"a":"\q","b":"\w","c":"\z"}`;
    assert.equal(detectIllegalEscapes(multiJson, 'json').details.length, 3);
    assert.deepEqual(detectIllegalEscapes(multiJson, 'json', true), {
        hasIllegal: true,
        details: [String.raw`非法转义序列: \q`],
    });
    const multiText = String.raw`one \q two \w three`;
    assert.equal(detectIllegalEscapes(multiText, 'text').details.length, 2);
    assert.deepEqual(detectIllegalEscapes(multiText, 'text', true), {
        hasIllegal: true,
        details: [String.raw`非法转义序列: \q`],
    });
});

test('trailing lone backslash is rejected while escaped trailing backslash stays valid', () => {
    assert.deepEqual(detectIllegalEscapes('abc\\', 'text'), {
        hasIllegal: true,
        details: ['非法转义序列: \\'],
    });
    assert.deepEqual(detectIllegalEscapes('{"a":"abc\\', 'json'), {
        hasIllegal: true,
        details: ['非法转义序列: \\'],
    });
    assert.deepEqual(detectIllegalEscapes('abc\\\\', 'text'), {
        hasIllegal: false,
        details: [],
    });
    assert.deepEqual(detectIllegalEscapes('{"a":"abc\\\\"}', 'json'), {
        hasIllegal: false,
        details: [],
    });
});

test('strings with heavy slash and hash delimiters scan cleanly and still catch illegal escapes', () => {
    const valid = JSON.stringify({
        url: 'https://example.com/a/b/c/#section/1//2/*ok*/\\u4e2d',
        color: '#ff00aa/#112233',
    });
    assert.deepEqual(jsonCheck(valid), { hasIllegal: false, details: [] });

    const invalid = '{"url":"https://example.com/a/b/c/#tag/\\q","ok":"1/2#3"}';
    assert.deepEqual(jsonCheck(invalid), {
        hasIllegal: true,
        details: [String.raw`非法转义序列: \q`],
    });
});

test('inconsistent escape detector skips non-JSON strings with escaped quotes and \\u without false positives', () => {
    const nonJson = JSON.stringify({
        note: 'plain text \\"quoted\\": not json \\u0041',
        nested: String.raw`  not a container \"key\": \"\\u0041\" `,
    });
    assert.equal(detectInconsistentEscapeLevels(nonJson), false);

    const inconsistentJson = String.raw`{"payload":"  {\\\"key\\\":\\\"\u0041\\\"}"}`;
    assert.equal(detectInconsistentEscapeLevels(inconsistentJson), true);
});
