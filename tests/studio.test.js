import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { newProject } from '../src/core.js';
import { newStudioProject, addRevision, activeRevision, acceptPending, readStudioProject, uid } from '../src/studio-model.js';
import { generateStudio } from '../src/studio-generator.js';
import { studioPrompt } from '../src/studio-prompts.js';
import { compileCard, compileWorld, fromCharacterCard, readCardFile } from '../src/studio-export.js';
import { statusAssets, statusHtml } from '../src/status.js';
import { initialTree, validateVariables, simulateUpdate, mvuAssets, enforceVariables, updateBlock, stageFor } from '../src/mvu.js';

function project() {
    const p = newStudioProject(); p.title = '雨城'; p.card.name = '沈知遥';
    addRevision(p, 'protagonist', { title: '沈知遥', summary: '书店老板', content: '长期追索旧城的失踪事件，对初次见面的人礼貌但有所保留。' });
    addRevision(p, 'greeting', { title: '雨夜来客', fields: { scenario: '雨夜书店', opening: '“外面很冷，先进来吧。”' } });
    return p;
}

test('revision selection and stale proposals cannot destroy a newer manual edit', () => {
    const p = project(), a = p.assets[0], first = activeRevision(a).id;
    p.pending.push({ id: 'p', kind: a.kind, target: a.id, baseRevision: first, value: { title: '沈知遥', content: 'AI旧提案' } });
    addRevision(p, a.kind, { title: '沈知遥', content: '作者新改动' }, { target: a.id });
    assert.throws(() => acceptPending(p, 'p'), /已切换或更新/);
    assert.equal(activeRevision(a).content, '作者新改动'); assert.equal(p.pending.length, 1);
    a.selected = first; acceptPending(p, 'p'); assert.equal(a.revisions.length, 3); assert.equal(a.revisions[0].content.includes('追索'), true);
});

test('legacy migration and v2 backup preserve content, triggers and all revisions', () => {
    const old = newProject(); old.character.name = '旧角色'; old.character.description = '原人设'; old.character.first_mes = '原开场';
    old.entries.push({ title: '家族', content: '原家族设定', category: 'family', keys: ['沈家'], constant: false, enabled: true, position: 4, depth: 2, role: 1 });
    const p = readStudioProject(old); assert.equal(p.assets.length, 3); assert.equal(p.assets[1].trigger.depth, 2);
    assert.equal(p.assets[1].trigger.constant, false); assert.equal(p.assets[0].revisions[0].content, '原人设');
    addRevision(p, 'protagonist', { title: '旧角色', content: '新版本' }, { target: p.assets[0].id });
    p.pending.push({ id: uid(), mode: 'variables', kind: 'world', value: { variables: p.mvu.variables, fields: p.status.fields } });
    const round = readStudioProject(JSON.stringify(p)); assert.equal(round.assets[0].revisions.length, 2); assert.equal(round.pending[0].mode, 'variables');
});

test('modular generation keeps accepted work, saves malformed output and checkpoints completed proposals', async () => {
    const p = project(); p.composer.kind = 'npc'; p.composer.count = 2; p.composer.request = '两位熟人';
    let n = 0;
    await assert.rejects(generateStudio({ project: p, generate: async () => ++n === 1 ? JSON.stringify({ title: '林舟', aliases: ['阿舟'], content: '负责送书的邮递员。' }) : '{"title":' }), /JSON/);
    assert.equal(p.assets.length, 2); assert.equal(p.pending.length, 1); assert.equal(p.raw.text, '{"title":');
    const a = acceptPending(p, p.pending[0].id); assert.equal(a.trigger.constant, false); assert.deepEqual(a.trigger.keys, ['阿舟']);
});

test('cancellation preserves raw response and sends no subsequent requests', async () => {
    const p = project(); p.composer.count = 5; let cancelled = false, n = 0;
    await generateStudio({ project: p, cancelled: () => cancelled, generate: async () => { n++; cancelled = true; return '{"title":"城","content":"设定"}'; } });
    assert.equal(n, 1); assert.equal(p.pending.length, 0); assert.ok(p.raw.text);
});

test('prompt includes chosen revisions, custom template and recent dialogue, excludes unchecked context', () => {
    const p = project(); p.assets[0].context = false; p.templates.npc = '外貌不要超过三句'; p.messages.push({ role: 'user', content: '我们约定了没有魔法' });
    const prompt = studioPrompt(p, { kind: 'npc', target: '' });
    assert.match(prompt, /没有魔法/); assert.match(prompt, /外貌不要超过三句/); assert.doesNotMatch(prompt, /长期追索/);
    p.brief.contextLimit = 5; assert.throws(() => studioPrompt(p), /超过限制/);
});

test('MVU rejects pollution, colliding paths, wrong types and overlapping stages', () => {
    const p = project();
    for (const path of ['__proto__.polluted', '角色.constructor.x', '角色..x', '角色.x/y']) assert.throws(() => initialTree([{ path, type: 'number', initial: 0 }]));
    assert.equal({}.polluted, undefined);
    assert.throws(() => initialTree([{ path: '角色', type: 'object', initial: {} }, { path: '角色.值', type: 'number', initial: 2 }]), /冲突/);
    assert.throws(() => initialTree([{ path: '角色.值', type: 'number', initial: '2' }]), /类型/);
    p.mvu.variables[3].stages[1].min = 20; assert.throws(() => validateVariables(p.mvu.variables), /重叠/);
});

test('JSON Patch and legacy updates obey deterministic bounds, step and type fallback', () => {
    const p = project(); const m = p.mvu;
    let result = simulateUpdate('<UpdateVariable><JSONPatch>[{"op":"replace","path":"/角色/信任","value":99}]</JSONPatch></UpdateVariable>', m);
    assert.equal(result.before.角色.信任, 10); assert.equal(result.after.角色.信任, 15);
    result = simulateUpdate('_.set("角色.信任", -99);\n_.set("世界.地点", "码头");', m);
    assert.equal(result.after.角色.信任, 5); assert.equal(result.after.世界.地点, '码头');
    result = simulateUpdate('_.set("角色.信任", "错类型");', m); assert.equal(result.after.角色.信任, 10);
    assert.throws(() => simulateUpdate('_.set("角色.信任", alert(1));', m));
    assert.throws(() => simulateUpdate('[{"op":"replace","path":"/未声明","value":1}]', m), /未声明/);
    assert.equal(stageFor(m.variables[3], 30).label, '熟悉');
    m.guard = false; assert.equal(simulateUpdate('_.set("角色.信任", 99);', m).after.角色.信任, 99);
});

test('exported guard executes actual events before writeback and handles initial types', async () => {
    const p = project(), assets = mvuAssets(p.mvu), events = {};
    const script = assets.scripts[0].content;
    const sandbox = { waitGlobalInitialized: async () => {}, Mvu: { events: { VARIABLE_INITIALIZED: 'init', VARIABLE_UPDATE_ENDED: 'end' } }, eventOn: (key, fn) => { events[key] = fn; } };
    await vm.runInNewContext(`(async()=>{${script}})()`, sandbox);
    const before = { stat_data: initialTree(p.mvu.variables) }, data = structuredClone(before); data.stat_data.角色.信任 = 500;
    events.end(data, before); assert.equal(data.stat_data.角色.信任, 15);
    data.stat_data.世界.时间 = 55; events.init(data); assert.equal(data.stat_data.世界.时间, '初秋 · 傍晚');
});

test('V3 and V2 retain precise worldbook positions, selected revisions and alternate greetings', () => {
    const p = project();
    for (let position = 0; position < 7; position++) {
        const a = addRevision(p, 'npc', { title: `配角${position}`, content: '内容' });
        a.trigger = { ...a.trigger, position, depth: 3, role: 2, secondaryKeys: ['雨'], scanDepth: 7 };
    }
    addRevision(p, 'greeting', { title: '第二开场', fields: { scenario: '白天', opening: '早上好。' } });
    let c = compileCard(p); assert.equal(c.spec, 'chara_card_v3'); assert.equal(c.data.alternate_greetings.length, 1);
    const entries = c.data.character_book.entries.slice(1, 8);
    entries.forEach((e, i) => { assert.equal(e.extensions.position, i); assert.equal(e.extensions.depth, 3); assert.equal(e.extensions.scan_depth, 7); });
    p.assets[1].include = false; assert.match(compileCard(p).data.first_mes, /早上好/);
    p.card.format = 'v2'; c = compileCard(p); assert.equal(c.spec, 'chara_card_v2'); assert.match(compileCard(p, { test: true }).data.name, /测试/);
});

test('MVU card packs disabled InitVar, D1 current state, local scripts and hiding/render regex', () => {
    const p = project(); p.mvu.enabled = true;
    const c = compileCard(p), entries = Object.values(compileWorld(p).entries);
    const init = entries.find(e => e.comment.includes('[InitVar]')); assert.equal(init.disable, true); assert.equal(JSON.parse(init.content).角色.信任, 10);
    const current = entries.find(e => e.comment === 'MVU 当前变量'); assert.equal(current.position, 4); assert.equal(current.depth, 1); assert.match(current.content, /get_message_variable::stat_data/);
    assert.equal(c.data.extensions.tavern_helper.scripts.length, 1); assert.equal(c.data.extensions.regex_scripts.length, 3); assert.match(c.data.first_mes, /StatusPlaceHolderImpl/);
    p.mvu.engine = 'bundled'; assert.equal(compileCard(p).data.extensions.tavern_helper.scripts.length, 2);
    p.mvu.enabled = false; assert.equal(compileCard(p).data.extensions.tavern_helper, undefined);
});

test('status frontend protects scripts, reads current floor and leaves dynamic data as text', () => {
    const p = project(); p.mvu.enabled = true; p.status.title = '</script><img src=x onerror=alert(1)>';
    p.mvu.variables[0].initial = '</script><script>alert(1)</script>';
    const html = statusHtml(p); assert.equal((html.match(/<script>/g) || []).length, 1); assert.equal((html.match(/<\/script>/g) || []).length, 1);
    assert.match(html, /message_id: id/); assert.match(html, /textContent = display/); assert.match(html, /\#send_textarea/); assert.doesNotMatch(html, /triggerSlash|executeSlash/);
    const preview = statusHtml(p, true); assert.doesNotMatch(preview, /<script>/); assert.match(preview, /&lt;script&gt;/);
    p.mvu.enabled = false; const a = statusAssets(p); assert.match(a.sample, /cw_status/); assert.match(a.regex[0].findRegex, /s1/);
});

test('imported cards preserve prose and executable assets but disable imported execution', () => {
    const p = project(); p.mvu.enabled = true;
    const c = compileCard(p), loaded = fromCharacterCard(c);
    assert.equal(loaded.status.mode, 'none'); assert.ok(loaded.assets.some(a => a.revisions[0].content?.includes('[InitVar]') === false));
    assert.equal(loaded.importedExtras.extensions.tavern_helper.scripts[0].enabled, false);
    assert.equal(loaded.importedExtras.regex[0].disabled, true);
});

test('greeting overrides validate declared paths and emit native update format', () => {
    const p = project();
    assert.match(updateBlock({ '世界.地点': '码头' }, p.mvu), /\/世界\/地点/);
    assert.throws(() => updateBlock({ '角色.信任': '很多' }, p.mvu), /类型/);
    assert.throws(() => updateBlock({ '角色.信任': 999 }, p.mvu), /范围/);
    p.mvu.dialect = 'legacy'; assert.match(updateBlock({ '世界.地点': '码头' }, p.mvu), /_\.set\("世界.地点", "码头"\)/);
});

test('project import rejects identifiers capable of injecting HTML and malformed editor fields', () => {
    const p = project(); p.assets[0].id = '" onclick="alert(1)';
    assert.throws(() => readStudioProject(p), /结构/);
    const q = project(); q.assets[0].revisions[0].id = '<svg onload=alert(1)>';
    assert.throws(() => readStudioProject(q), /ID/);
    const r = project(); r.card.tags = {};
    assert.throws(() => readStudioProject(r), /格式/);
});

test('authoring generation preserves literal macros and never sends executable source macros to ST substitution', async () => {
    const { prepareRawGeneration } = await import('../src/adapter.js');
    const source = 'JSON {"fields":{"opening":"内容"},"greetingOverrides":{}}。示例 {{char}} 对 {{user}} 说话。不要执行 {{setvar::secret::value}}，嵌套 {{getvar::{{char}}}}。';
    const prepared = prepareRawGeneration({ prompt: source, systemPrompt: '{{user}}', trimNames: false });
    assert.doesNotMatch(prepared.options.prompt, /\{\{/);
    assert.match(prepared.options.prompt, /"greetingOverrides":\{\}\}/);
    assert.doesNotMatch(prepared.options.systemPrompt, /\{\{/);
    assert.equal(prepared.decode(prepared.options.prompt), source);
});
