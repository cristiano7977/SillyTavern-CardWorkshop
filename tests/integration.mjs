// Run against a local SillyTavern checkout with dependencies already installed.
// ST_ROOT=/path/to/SillyTavern PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/integration.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { character, entry } from './fixtures.js';
import { defaultStatus } from '../src/core.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stRoot = process.env.ST_ROOT;
if (!stRoot) throw new Error('Set ST_ROOT to a local SillyTavern checkout.');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'card-workshop-test-'));
fs.mkdirSync(path.join(temporary, 'default-user/extensions'), { recursive: true });
fs.cpSync(root, path.join(temporary, 'default-user/extensions/card-workshop'), { recursive: true, filter: source => !['.git', 'node_modules', 'test-results'].includes(path.basename(source)) });
if (process.env.TH_ROOT) fs.cpSync(process.env.TH_ROOT, path.join(temporary, 'default-user/extensions/JS-Slash-Runner'), { recursive: true });
fs.copyFileSync(path.join(stRoot, 'default/config.yaml'), path.join(temporary, 'config.yaml'));
const log = fs.openSync(path.join(temporary, 'server.log'), 'w');
const port = process.env.ST_TEST_PORT || '18479';
const child = spawn(process.execPath, ['server.js', '--configPath', path.join(temporary, 'config.yaml'), '--dataRoot', temporary, '--port', port, '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: stRoot, env: process.env, stdio: ['ignore', log, log] });
let browser, modelServer;
try {
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 90_000;
    while (!await fetch(base).then(r => r.ok).catch(() => false)) {
        if (child.exitCode !== null || Date.now() > deadline) throw new Error('SillyTavern startup failed.');
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    const settingsPath = path.join(temporary, 'default-user/settings.json');
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    settings.firstRun = false;
    fs.writeFileSync(settingsPath, JSON.stringify(settings));
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#cw-settings-entry', { state: 'attached', timeout: 90_000 });
    // The extension must load through ST's own manifest loader.
    assert.equal(await page.locator('#cw-menu-entry').count(), 1);
    await page.evaluate(() => {
        for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
        document.querySelector('#cw-settings-entry button').click();
    });
    await page.waitForSelector('#cw-dialog[open]');
    assert.equal(await page.locator('.cw-module').count(), 17);
    await page.locator('[data-action="example"]').click();
    await page.screenshot({ path: path.join(temporary, 'create.png') });
    const generated = [], responses = [
        { title: '雨城', content: '雨城是一座海边旧城，街区由旧书店与码头相连。' },
        { title: '沈知遥', summary: '独立生活的书店老板', content: '三十岁的书店老板。克制、认真、守约，习惯替客人留下书签。' },
        { title: '沈知遥', summary: '更有日常生活感的老板', content: '三十岁的书店老板。她会烤饼干，但总把边角烤焦，留给自己吃。' },
        { title: '雨夜来客', fields: { scenario: '雨夜的旧书店', opening: '“外面冷，先进来吧。”她合上书，给你让出门口的位置。' } },
    ];
    modelServer = createServer(async (req, res) => {
        let text = ''; for await (const chunk of req) text += chunk;
        const body = JSON.parse(text || '{}');
        generated.push(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'cw-test', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(responses.shift()) }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 } }));
    });
    modelServer.listen(0, '127.0.0.1'); await once(modelServer, 'listening');
    await page.evaluate(async url => {
        const { oai_settings } = await import('/scripts/openai.js');
        Object.assign(oai_settings, { chat_completion_source: 'custom', custom_url: url, custom_model: 'cw-test', custom_include_body: '', custom_exclude_body: '', custom_include_headers: '', stream_openai: false });
        const original = SillyTavern.getContext.bind(SillyTavern);
        SillyTavern.getContext = () => ({ ...original(), onlineStatus: 'test-connected', generateRaw: options => original().generateRaw({ ...options, api: 'openai' }) });
    }, `http://127.0.0.1:${modelServer.address().port}/v1`);
    const generateAndAccept = async () => {
        await page.locator('[data-action="generate"]').click();
        await page.waitForFunction(() => document.querySelector('#cw-notice')?.textContent.includes('生成完成'));
        await page.locator('[data-action="accept"]').click();
    };
    await generateAndAccept();
    await page.locator('[data-kind="protagonist"]').click(); await generateAndAccept();
    await page.locator('[data-tab="library"]').click();
    await page.locator('[data-action="revise"]').click();
    await page.locator('[data-bind="project.composer.request"]').fill('增加具体的生活细节'); await generateAndAccept();
    await page.locator('[data-kind="greeting"]').click(); await generateAndAccept();
    assert.equal(generated.length, 4); assert.equal(responses.length, 0);
    assert.ok(generated[2].messages.some(m => m.content.includes('指定目标')));
    assert.equal(generated[0].stream, false);
    await page.locator('[data-tab="library"]').click();
    await page.locator('.cw-asset').nth(1).locator('button').click();
    assert.equal(await page.locator('[data-bind="selectedRevision"] option').count(), 2);
    await page.locator('[data-bind="project.assets.1.trigger.position"]').selectOption('4');
    await page.locator('[data-bind="project.assets.1.trigger.depth"]').fill('3');
    await page.locator('[data-bind="project.assets.1.trigger.role"]').selectOption('2');
    await page.locator('[data-bind="project.assets.1.trigger.keys"]').fill('沈知遥，知遥');
    await page.screenshot({ path: path.join(temporary, 'library.png') });
    await page.locator('[data-tab="status"]').click();
    await page.locator('[data-bind="project.status.theme"]').selectOption('jade');
    assert.equal(await page.frameLocator('#cw-preview').locator('#cw-state').count(), 1);
    await page.screenshot({ path: path.join(temporary, 'desktop.png') });
    await page.locator('[data-tab="export"]').click();
    await page.locator('[data-bind="project.card.name"]').fill('沈知遥');
    const [plainDownload] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="export-card"]').click()]);
    const plain = JSON.parse(fs.readFileSync(await plainDownload.path(), 'utf8'));
    assert.equal(plain.spec, 'chara_card_v3');
    assert.equal(plain.data.character_book.entries[1].extensions.depth, 3);
    assert.match(plain.data.character_book.entries[1].content, /饼干/);
    const regexResult = await page.evaluate(async script => {
        const engine = await import('/scripts/extensions/regex/engine.js');
        const status = await import('/scripts/extensions/third-party/card-workshop/src/status.js');
        const world = await import('/scripts/world-info.js');
        const exp = await import('/scripts/extensions/third-party/card-workshop/src/studio-export.js');
        const p = SillyTavern.getContext().extensionSettings.card_workshop.project;
        const html = engine.runRegexScript(script, status.statusAssets(p).sample);
        return { html, converted: world.convertCharacterBook(exp.compileCard(p).data.character_book) };
    }, plain.data.extensions.regex_scripts[0]);
    assert.match(regexResult.html, /cw-status-card/); assert.doesNotMatch(regexResult.html, /\$1|<cw_status>/);
    assert.equal(regexResult.converted.entries[1].depth, 3);
    await page.locator('[data-tab="mvu"]').click();
    await page.locator('[data-bind="project.mvu.enabled"]').check();
    await page.locator('[data-action="simulation-example"]').click();
    await page.locator('[data-action="simulate"]').click();
    assert.match(await page.locator('#cw-simulation-result').innerText(), /15/);
    await page.screenshot({ path: path.join(temporary, 'mvu.png') });
    await page.locator('[data-tab="export"]').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="export-card"]').click()]);
    const exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(exported.data.extensions.tavern_helper.scripts.length, 1);
    assert.equal(exported.data.extensions.regex_scripts.length, 3);
    assert.ok(exported.data.character_book.entries.find(e => e.comment.includes('[InitVar]') && !e.enabled));
    // MVU's display regex must survive the real ST engine without corrupting frontend JavaScript.
    const statusHtml = await page.evaluate(async script => {
        const engine = await import('/scripts/extensions/regex/engine.js');
        return engine.runRegexScript(script, '<StatusPlaceHolderImpl/>');
    }, exported.data.extensions.regex_scripts.at(-1));
    assert.match(statusHtml, /getCurrentMessageId/); assert.match(statusHtml, /message_id: id/);
    const js = statusHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
    new Function(js);
    await page.locator('[data-action="import"]').click();
    await page.waitForFunction(() => document.querySelector('#cw-notice')?.textContent.includes('已导入「'));
    const imported = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const response = await fetch('/api/characters/all', { method: 'POST', headers: ctx.getRequestHeaders(), body: '{}' });
        const shallow = (await response.json()).find(c => c.name === '沈知遥');
        if (!shallow) return null;
        return await (await fetch('/api/characters/get', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ avatar_url: shallow.avatar }) })).json();
    });
    assert.ok(imported);
    const world = JSON.parse(fs.readFileSync(path.join(temporary, 'default-user/worlds', `${imported.data.extensions.world}.json`), 'utf8'));
    assert.equal(Object.keys(world.entries).length, 6);
    assert.equal(world.entries[1].position, 4); assert.equal(world.entries[1].depth, 3);
    assert.equal(imported.data.extensions.regex_scripts.length, 3);
    assert.equal(imported.data.extensions.tavern_helper.scripts.length, 1);
    assert.equal(imported.data.character_book.name, imported.data.extensions.world);
    await page.locator('[data-action="close"]').click();
    if (process.env.TH_ROOT) {
        // Real Tavern Helper iframe + real message variable storage. The MVU update engine
        // is verified separately against official source by scripts/mvu-compat.mjs.
        await page.waitForFunction(() => !!window.TavernHelper?.replaceVariables);
        await page.evaluate(async () => {
            const host = await import('/script.js');
            const regex = await import('/scripts/extensions/regex/engine.js');
            const ctx = SillyTavern.getContext();
            const index = ctx.characters.findIndex(c => c.name === '沈知遥');
            const char = ctx.characters[index]; regex.allowScopedScripts(char);
            // Expose only the official getMvuData contract; persistence stays in real Helper.
            TavernHelper.initializeGlobal('Mvu', { getMvuData: options => TavernHelper.getVariables(options), events: { VARIABLE_INITIALIZED: 'mag_variable_initialized', VARIABLE_UPDATE_ENDED: 'mag_variable_update_ended' } });
            await host.selectCharacterById(index);

        });
        await page.waitForFunction(() => SillyTavern.getContext().chat.length > 0);
        await page.evaluate(async () => {
            const { initialTree } = await import('/scripts/extensions/third-party/card-workshop/src/mvu.js');
            TavernHelper.replaceVariables({ stat_data: initialTree(SillyTavern.getContext().extensionSettings.card_workshop.project.mvu.variables) }, { type: 'message', message_id: 0 });
        });
        const cancel = page.getByRole('button', { name: '取消', exact: true });
        if (await cancel.count()) await cancel.last().click();
        await page.frameLocator('#chat iframe').first().locator('[data-field="0"]').filter({ hasText: '初秋 · 傍晚' }).waitFor();
        await page.evaluate(() => { for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close(); });
        await page.evaluate(() => TavernHelper.replaceVariables({ stat_data: { 世界: { 时间: '次日清晨', 地点: '码头' }, 角色: { 心情: '期待', 信任: 15 } } }, { type: 'message', message_id: 0 }));
        await page.frameLocator('#chat iframe').first().locator('[data-field="1"]').filter({ hasText: '码头' }).waitFor();
        await page.screenshot({ path: path.join(temporary, 'helper-status.png') });
        console.log('PASS real Tavern Helper frontend render and message variable refresh');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => document.querySelector('#cw-settings-entry button').click());
    for (const tab of ['create', 'library', 'status', 'mvu', 'export']) {
        await page.locator(`[data-tab="${tab}"]`).click();
        assert.equal(await page.evaluate(() => document.querySelector('#cw-panel').scrollWidth > innerWidth), false, `mobile ${tab}`);
    }
    await page.locator('[data-tab="create"]').click();
    await page.screenshot({ path: path.join(temporary, 'mobile.png') });
    await page.locator('[data-action="close"]').click();
    await new Promise(resolve => setTimeout(resolve, 1600));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#cw-settings-entry', { state: 'attached' });
    const saved = await page.evaluate(() => SillyTavern.getContext().extensionSettings.card_workshop.project);
    assert.equal(saved.assets.length, 3); assert.equal(saved.assets[1].revisions.length, 2); assert.equal(saved.assets[1].trigger.depth, 3); assert.equal(saved.mvu.enabled, true);
    assert.deepEqual(errors, []);
    console.log('PASS native loading, modular generation, revision preservation, editing, V3/MVU export, actual import/binding, ST regex, all mobile tabs, persistence');
    console.log(`Test artifacts: ${temporary}`);
} catch (error) {
    console.error(error);
    console.error(fs.readFileSync(path.join(temporary, 'server.log'), 'utf8').slice(-5000));
    console.error(`Test artifacts: ${temporary}`);
    process.exitCode = 1;
} finally {
    if (browser) await browser.close();
    if (modelServer) { modelServer.closeAllConnections(); await new Promise(resolve => modelServer.close(resolve)); }
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    fs.closeSync(log);
}
