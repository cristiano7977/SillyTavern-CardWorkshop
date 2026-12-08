// Run against a local SillyTavern checkout with dependencies already installed.
// ST_ROOT=/path/to/SillyTavern PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node tests/integration.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
fs.copyFileSync(path.join(stRoot, 'default/config.yaml'), path.join(temporary, 'config.yaml'));
const log = fs.openSync(path.join(temporary, 'server.log'), 'w');
const port = process.env.ST_TEST_PORT || '18479';
const child = spawn(process.execPath, ['server.js', '--configPath', path.join(temporary, 'config.yaml'), '--dataRoot', temporary, '--port', port, '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: stRoot, env: process.env, stdio: ['ignore', log, log] });
let browser;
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
    assert.equal(await page.locator('.cw-category').count(), 14);
    await page.locator('[data-action="example"]').click();
    await page.screenshot({ path: path.join(temporary, 'plan.png') });
    await page.locator('[data-bind="brief.count"]').evaluate(node => { node.value = '6'; node.dispatchEvent(new Event('input', { bubbles: true })); });
    // Exercise ST's actual generateRaw request path; intercept only the model HTTP response.
    const generated = [];
    const entries = ['background', 'rules', 'npc', 'location', 'relationship', 'plot'].map((category, i) => entry(category, `测试设定${i + 1}`));
    const responses = [character, { entries: entries.slice(0, 3) }, { entries: entries.slice(3) }, defaultStatus()];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        generated.push(route.request().postDataJSON());
        const content = JSON.stringify(responses.shift());
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] } });
    });
    await page.evaluate(() => {
        const original = SillyTavern.getContext.bind(SillyTavern);
        window.cwOriginalContext = original;
        SillyTavern.getContext = () => ({ ...original(), onlineStatus: 'test-connected', generateRaw: options => original().generateRaw({ ...options, api: 'openai' }) });
    });
    await page.locator('[data-action="generate-full"]').click();
    await page.waitForFunction(() => document.querySelector('#cw-notice')?.textContent.includes('生成完成'));
    assert.equal(responses.length, 0); assert.equal(generated.length, 4);
    assert.equal(generated[0].stream, false);
    assert.ok(generated[0].messages.some(m => m.content.includes('创作材料')));
    assert.equal(await page.locator('[data-action="import"]').isEnabled(), true);
    await page.locator('[data-tab="world"]').click();
    assert.equal(await page.locator('.cw-entry').count(), 6);
    await page.locator('.cw-entry').nth(2).locator('summary').click();
    await page.locator('[data-bind="entries.2.position"]').selectOption('4');
    await page.locator('[data-bind="entries.2.depth"]').fill('3');
    await page.locator('[data-bind="entries.2.role"]').selectOption('2');
    await page.locator('[data-bind="entries.2.keys"]').fill('林舟，阿舟');
    await page.locator('[data-tab="status"]').click();
    await page.locator('[data-bind="status.theme"]').selectOption('jade');
    await page.screenshot({ path: path.join(temporary, 'desktop.png') });
    assert.equal(await page.frameLocator('#cw-preview').locator('.cw-status-card').count(), 1);
    await page.locator('[data-tab="export"]').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="export-card"]').click()]);
    const exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(exported.data.character_book.entries[2].extensions.depth, 3);
    assert.equal(exported.data.character_book.entries[2].extensions.role, 2);
    assert.deepEqual(exported.data.character_book.entries[2].keys, ['林舟', '阿舟']);
    await page.locator('[data-action="import"]').click();
    await page.waitForFunction(() => document.querySelector('#cw-notice')?.textContent.includes('已导入「'));
    const imported = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const response = await fetch('/api/characters/all', { method: 'POST', headers: ctx.getRequestHeaders(), body: '{}' });
        const shallow = (await response.json()).find(c => c.name === '沈知遥');
        if (!shallow) return null;
        const full = await fetch('/api/characters/get', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ avatar_url: shallow.avatar }) });
        return await full.json();
    });
    assert.ok(imported, 'character was saved by the actual ST endpoint');
    const worldPath = path.join(temporary, 'default-user/worlds', `${imported.data.extensions.world}.json`);
    const world = JSON.parse(fs.readFileSync(worldPath, 'utf8'));
    assert.equal(Object.keys(world.entries).length, 7);
    assert.equal(world.entries[2].position, 4); assert.equal(world.entries[2].depth, 3);
    assert.equal(imported.data.extensions.regex_scripts.length, 1);
    assert.equal(imported.data.character_book.name, imported.data.extensions.world);
    const regexResult = await page.evaluate(async (script) => {
        const engine = await import('/scripts/extensions/regex/engine.js');
        const core = await import('/scripts/extensions/third-party/card-workshop/src/core.js');
        const world = await import('/scripts/world-info.js');
        const project = SillyTavern.getContext().extensionSettings.card_workshop.project;
        const sample = core.buildStatusAssets(project.status).sample;
        const html = engine.runRegexScript(script, sample);
        const formatted = SillyTavern.getContext().messageFormatting(html, '沈知遥', false, false, 0);
        return { html, formatted, roundtrip: world.convertCharacterBook(core.toCard(project).data.character_book) };
    }, imported.data.extensions.regex_scripts[0]);
    assert.match(regexResult.html, /cw-status-card/); assert.match(regexResult.html, /周一/);
    assert.doesNotMatch(regexResult.html, /<cw_status>|\$1/);
    assert.match(regexResult.formatted, /cw-status-card/); assert.match(regexResult.formatted, /background:/);
    assert.equal(regexResult.roundtrip.entries[2].depth, 3);
    await page.locator('[data-action="close"]').click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => document.querySelector('#cw-settings-entry button').click());
    await page.locator('[data-tab="plan"]').click();
    assert.equal(await page.evaluate(() => document.querySelector('#cw-dialog').scrollWidth > innerWidth), false);
    await page.screenshot({ path: path.join(temporary, 'mobile.png') });
    await page.locator('[data-action="close"]').click();
    // Save is debounced in ST; wait for it before checking a real page reload.
    await new Promise(resolve => setTimeout(resolve, 1500));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#cw-settings-entry', { state: 'attached' });
    const saved = await page.evaluate(() => SillyTavern.getContext().extensionSettings.card_workshop.project);
    assert.equal(saved.entries.length, 6); assert.equal(saved.entries[2].depth, 3); assert.equal(saved.status.theme, 'jade');
    assert.deepEqual(errors, []);
    console.log('PASS native loading, staged generation, editing, export, real import/binding, ST regex, mobile layout, persistence');
    console.log(`Test artifacts: ${temporary}`);
} catch (error) {
    console.error(error);
    console.error(fs.readFileSync(path.join(temporary, 'server.log'), 'utf8').slice(-5000));
    console.error(`Test artifacts: ${temporary}`);
    process.exitCode = 1;
} finally {
    if (browser) await browser.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
    fs.closeSync(log);
}
