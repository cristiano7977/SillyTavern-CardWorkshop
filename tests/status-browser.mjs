// Browser contract test for our exported frontend, using controlled per-message host data.
import assert from 'node:assert/strict';
import { newStudioProject } from '../src/studio-model.js';
import { statusHtml } from '../src/status.js';
import { initialTree, simulateUpdate } from '../src/mvu.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
try {
    const page = await browser.newPage();
    const p = newStudioProject(); p.mvu.enabled = true; p.status.mode = 'combined';
    p.status.fields.push({ group: '角色', label: '信任', path: '角色.信任', example: '10', rule: '' });
    p.status.actions = ['询问 <script>不要执行</script> | /trigger'];
    const before = initialTree(p.mvu.variables);
    const after = simulateUpdate('_.set("角色.信任", 80);\n_.set("世界.地点", "码头");', p.mvu).after;
    await page.setContent('<textarea id="send_textarea"></textarea><iframe id="state"></iframe>');
    const html = statusHtml(p);
    await page.evaluate(({ html, before, after }) => {
        const frame = document.querySelector('#state');
        frame.srcdoc = html.replace('<script>', `<script>window.floor=0;window.trees=${JSON.stringify([before, after])};window.messages=['第一楼原文','第二楼原文<UpdateVariable>隐藏的更新</UpdateVariable>'];window.getCurrentMessageId=()=>window.floor;window.getChatMessages=id=>[{message:window.messages[id]}];window.Mvu={getMvuData:({message_id})=>({stat_data:window.trees[message_id]})};window.waitGlobalInitialized=async()=>{};</script><script>`);
    }, { html, before, after });
    const frame = page.frameLocator('#state');
    await frame.locator('[data-field="3"]').waitFor();
    assert.equal(await frame.locator('[data-field="3"]').innerText(), '10');
    assert.equal(await frame.locator('#cw-story').innerText(), '第一楼原文');
    // Changing a later message must not affect the old floor.
    await page.evaluate(() => { document.querySelector('#state').contentWindow.trees[1].角色.信任 = 60; });
    await page.waitForTimeout(1100);
    assert.equal(await frame.locator('[data-field="3"]').innerText(), '10');
    await page.evaluate(() => { document.querySelector('#state').contentWindow.floor = 1; });
    await page.waitForTimeout(1100);
    assert.equal(await frame.locator('[data-field="3"]').innerText(), '60');
    assert.equal(await frame.locator('#cw-story').innerText(), '第二楼原文');
    assert.equal(await frame.locator('.stage').last().innerText(), '熟悉');
    await page.evaluate(() => { document.querySelector('#state').contentWindow.trees[1].世界.地点 = '<img src=x onerror="parent.pwned=1">'; });
    await page.waitForTimeout(1100);
    assert.match(await frame.locator('[data-field="1"]').innerText(), /<img/);
    assert.equal(await frame.locator('img').count(), 0);
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    await frame.locator('[data-choice]').click();
    assert.equal(await page.locator('#send_textarea').inputValue(), p.status.actions[0]);
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    console.log('PASS exported status: per-floor state, refreshed swipe data, stage, plain text safety, action fills input only');
} finally { await browser.close(); }
