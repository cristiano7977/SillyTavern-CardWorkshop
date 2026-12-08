import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlan, generateProject, applyResponse } from '../src/generator.js';
import { projectFixture, entry, character } from './fixtures.js';
import { defaultStatus } from '../src/core.js';

test('plan covers each selected category and does not duplicate permanent background/rules', () => {
    const brief = { categories: ['background', 'rules', 'npc', 'location'], count: 12 };
    const plan = makePlan(brief);
    assert.equal(plan.length, 12); assert.equal(plan.filter(x => x === 'background').length, 1); assert.equal(plan.filter(x => x === 'rules').length, 1);
    assert.deepEqual(makePlan({ categories: ['background', 'rules'], count: 30 }), ['background', 'rules']);
    assert.throws(() => makePlan({ categories: [], count: 1 }));
});

test('full generation checkpoints in order and replaces old lore only after first valid world batch', async () => {
    const project = projectFixture(); project.brief.categories = ['npc']; project.brief.count = 4;
    const responses = [character, { entries: [entry('npc', 'A'), entry('npc', 'B'), entry('npc', 'C')] }, { entries: [entry('npc', 'D')] }, defaultStatus()];
    const checkpoints = []; const progress = []; const calls = [];
    const result = await generateProject({ project, mode: 'full', generate: async opts => { calls.push(opts); return JSON.stringify(responses.shift()); }, onCheckpoint: p => checkpoints.push(p), onProgress: p => progress.push(p) });
    assert.equal(checkpoints.length, 4); assert.equal(checkpoints[0].entries[0].title, '林舟');
    assert.deepEqual(result.project.entries.map(x => x.title), ['A', 'B', 'C', 'D']);
    assert.deepEqual(result.project.entries.map(x => x.id), [0, 1, 2, 3]);
    assert.equal(progress.at(-1).total, 4); assert.equal(calls[0].trimNames, false);
    assert.equal(project.entries[0].title, '林舟');
});

test('world-only generation appends and cancellation does not apply the pending response or send more requests', async () => {
    const project = projectFixture(); project.brief.categories = ['npc']; project.brief.count = 7;
    let stop = false, calls = 0; const checkpoints = [];
    const result = await generateProject({ project, mode: 'world', generate: async () => { calls++; if (calls === 2) stop = true; return { entries: [entry('npc', 'A'), entry('npc', 'B'), entry('npc', 'C')] }; }, cancelled: () => stop, onCheckpoint: p => checkpoints.push(p) });
    assert.equal(calls, 2); assert.equal(result.cancelled, true); assert.equal(checkpoints.length, 1);
    assert.equal(result.project.entries.length, 4); assert.equal(result.project.entries[0].title, '林舟');
});

test('bad model response preserves last valid checkpoint and raw output for repair', async () => {
    const project = projectFixture(); project.brief.categories = ['npc']; project.brief.count = 4;
    let calls = 0, last, raw;
    await assert.rejects(generateProject({ project, mode: 'world', generate: async () => ++calls === 1 ? { entries: [entry(), entry('npc', 'B'), entry('npc', 'C')] } : '{broken', onCheckpoint: p => { last = p; }, onRaw: data => { raw = data; } }), /JSON/);
    assert.equal(last.entries.length, 4); assert.equal(raw.raw, '{broken'); assert.equal(raw.meta.plan.length, 1);
    const fixed = applyResponse(last, raw.meta, { entries: [entry('npc', '修复条目')] });
    assert.equal(fixed.entries.length, 5);
});

test('polishing changes only content and keeps manually edited triggers', () => {
    const project = projectFixture(); project.entries[0].position = 4; project.entries[0].depth = 2;
    const next = applyResponse(project, { kind: 'entry', id: 0, plan: ['npc'] }, { entries: [{ ...entry('npc', '错误新名字'), content: '润色正文', constant: true }] });
    assert.equal(next.entries[0].title, '林舟'); assert.equal(next.entries[0].position, 4); assert.equal(next.entries[0].depth, 2); assert.equal(next.entries[0].constant, false); assert.equal(next.entries[0].content, '润色正文');
    assert.throws(() => applyResponse(project, { kind: 'world', plan: ['npc', 'npc'] }, { entries: [entry()] }), /应返回 2/);
});
