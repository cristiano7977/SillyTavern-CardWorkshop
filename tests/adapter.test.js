import test from 'node:test';
import assert from 'node:assert/strict';
import { importToTavern } from '../src/adapter.js';
import { projectFixture } from './fixtures.js';

function mocks(overrides = {}) {
    const calls = [];
    return { calls, getContext: () => ({ name1: '测试用户', getRequestHeaders: () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'test-token' }), getCharacters: async () => {} }), refreshWorlds: async () => {}, request: async (url, options) => { calls.push({ url, ...options }); return Response.json(url.includes('characters') ? { file_name: '沈知遥' } : { ok: true }); }, ...overrides };
}

test('native import binds a unique world, keeps embedded lore/regex, and uses correct multipart headers', async () => {
    const m = mocks(); const project = projectFixture();
    const result = await importToTavern(project, m);
    assert.equal(m.calls[0].url, '/api/worldinfo/edit'); assert.equal(m.calls[1].url, '/api/characters/import');
    assert.equal(m.calls[1].headers.has('Content-Type'), false); assert.equal(m.calls[1].headers.get('X-CSRF-Token'), 'test-token');
    const card = JSON.parse(await m.calls[1].body.get('avatar').text());
    assert.equal(card.data.extensions.world, JSON.parse(m.calls[0].body).name);
    assert.equal(card.data.character_book.name, card.data.extensions.world);
    assert.equal(card.data.extensions.regex_scripts.length, 1);
    assert.equal(m.calls[1].body.has('preserved_name'), false);
    assert.equal(result.avatar, '沈知遥.png');
    const result2 = await importToTavern(project, mocks()); assert.notEqual(result2.worldName, result.worldName);
});

test('failed world write prevents character import', async () => {
    let calls = 0;
    await assert.rejects(importToTavern(projectFixture(), mocks({ request: async () => { calls++; return new Response('', { status: 500 }); } })), /角色尚未导入/);
    assert.equal(calls, 1);
});

test('failed card import reports the already saved world', async () => {
    await assert.rejects(importToTavern(projectFixture(), mocks({ request: async url => url.includes('worldinfo') ? Response.json({ ok: true }) : new Response('', { status: 500 }) })), /配套世界书已保存/);
});

test('refresh failure is reported as a warning after successful import', async () => {
    const result = await importToTavern(projectFixture(), mocks({ refreshWorlds: async () => { throw new Error('refresh'); } }));
    assert.equal(result.avatar, '沈知遥.png'); assert.equal(result.warnings.length, 1);
});

test('disabled status and empty lore do not create an unused world', async () => {
    const project = projectFixture(); project.entries = []; project.status.enabled = false;
    const m = mocks(); const result = await importToTavern(project, m);
    assert.equal(m.calls.length, 1); assert.equal(result.worldName, null);
});
