import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelJson, normalizeEntry, normalizeCharacter, buildStatusAssets, defaultStatus, toCard, toWorldInfo, readProject, auditProject, newProject } from '../src/core.js';
import { entry, character, projectFixture } from './fixtures.js';

test('extracts fenced or surrounded JSON while respecting braces and escaped quotes inside strings', () => {
    const data = { text: 'a { nested } and "quoted" value', nested: { value: 1 } };
    for (const raw of [JSON.stringify(data), `\uFEFF${JSON.stringify(data)}`, `说明\n\`\`\`json\n${JSON.stringify(data)}\n\`\`\``, `下面是结果：${JSON.stringify(data)}\n完成。`]) assert.deepEqual(parseModelJson(raw), data);
});

test('rejects truncated JSON and executable strings without evaluating them', () => {
    for (const raw of ['{"name":"未完成', 'globalThis.pwned=true', '[]', 'null']) assert.throws(() => parseModelJson(raw));
    assert.equal(globalThis.pwned, undefined);
});

test('rejects incomplete character and green-light entries without triggers', () => {
    assert.throws(() => normalizeCharacter({ name: 'name' }), /缺少/);
    assert.throws(() => normalizeEntry({ ...entry(), keys: [] }), /关键词/);
    assert.equal(normalizeEntry({ ...entry(), keys: [], constant: true }).constant, true);
    assert.equal(normalizeCharacter(character).alternate_greetings.length, 2);
});

test('maps all seven insertion positions and conditional trigger fields into both export formats', () => {
    const project = projectFixture();
    project.status.enabled = false;
    project.entries = Array.from({ length: 7 }, (_, position) => ({ ...entry('location', `地点${position}`), id: position, position, depth: 7, role: 2, secondaryKeys: ['雨天'], selectiveLogic: 3, probability: 70, enabled: position !== 3 }));
    const world = toWorldInfo(project);
    const card = toCard(project);
    for (let i = 0; i < 7; i++) {
        const wi = world.entries[i]; const cb = card.data.character_book.entries[i];
        assert.equal(wi.position, i); assert.equal(cb.extensions.position, i);
        assert.equal(cb.extensions.depth, 7); assert.equal(cb.extensions.role, 2);
        assert.equal(cb.selective, true); assert.deepEqual(cb.secondary_keys, ['雨天']);
        assert.equal(wi.selectiveLogic, 3); assert.equal(cb.extensions.selectiveLogic, 3);
        assert.equal(cb.extensions.probability, 70); assert.equal(cb.enabled, i !== 3);
        assert.equal(wi.matchWholeWords, false); assert.equal(cb.extensions.match_whole_words, false);
    }
    assert.equal(card.spec, 'chara_card_v2');
    assert.deepEqual(card.data.extensions.regex_scripts, []);
});

test('status sample matches its regex and generated HTML uses each capture in the right order', () => {
    const status = defaultStatus();
    const { regex, sample, html, preview } = buildStatusAssets(status);
    const matcher = new RegExp(regex.findRegex.slice(1, -2), 'g');
    const matches = [...sample.matchAll(matcher)];
    assert.equal(matches.length, 1);
    assert.deepEqual(matches[0].slice(1), status.fields.map(f => f.example));
    assert.match(html, /\$4/); assert.doesNotMatch(preview, /\$[1-8]/);
    assert.match(preview, /初次见面/);
    assert.equal(regex.markdownOnly, true); assert.equal(regex.promptOnly, false);
    assert.deepEqual(regex.placement, [2]);
});

test('status is scoped to a character, and its always-on output protocol is embedded once', () => {
    const project = projectFixture();
    const card = toCard(project);
    assert.equal(card.data.extensions.regex_scripts.length, 1);
    const protocol = card.data.character_book.entries.at(-1);
    assert.equal(protocol.constant, true); assert.equal(protocol.extensions.position, 4); assert.equal(protocol.extensions.depth, 0);
    assert.match(protocol.content, /<cw_status>/);
    assert.equal(project.entries.length, 1, 'export must not mutate the draft');
});

test('preview escapes markup, labels cannot introduce capture substitutions, and runtime regex rejects HTML values', () => {
    const status = defaultStatus();
    status.title = '$1 {{user}} <img src=x onerror=alert(1)>';
    status.fields[0].label = '$2 <script>x</script>';
    status.fields[0].example = 'A & B <img src=x>';
    const assets = buildStatusAssets(status);
    assert.doesNotMatch(assets.html, /<script|<img|\{\{user\}\}/);
    assert.match(assets.html, /&#36;1/);
    assert.match(assets.preview, /A &amp; B/);
    assert.equal(new RegExp(assets.regex.findRegex.slice(1, -2), 'g').test(assets.sample.replace('<s1>', '<s1><img src=x>')), false);
});

test('unfinished draft edits survive project round trips without invented replacement text', () => {
    const project = newProject();
    project.entries = [{ ...entry(), id: 8, title: '', content: '', keys: [] }];
    project.status.fields[0].label = '';
    const restored = readProject(JSON.stringify(project));
    assert.equal(restored.entries[0].title, ''); assert.equal(restored.entries[0].content, '');
    assert.equal(restored.status.fields[0].label, '');
    assert.throws(() => toCard(restored));
});

test('project importer rejects unrelated card files and unbounded entries', () => {
    assert.throws(() => readProject(toCard(projectFixture())), /工程/);
    const project = projectFixture(); project.entries = Array(201).fill(entry());
    assert.throws(() => readProject(project), /200/);
});

test('quality checks flag duplicate titles, broad triggers, and always-on secrets', () => {
    const project = projectFixture();
    project.entries.push({ ...entry('secret'), constant: true, keys: ['学校'], id: 1 });
    const messages = auditProject(project).map(x => x.message).join('\n');
    assert.match(messages, /重复/); assert.match(messages, /提前剧透/); assert.match(messages, /宽泛/);
});
