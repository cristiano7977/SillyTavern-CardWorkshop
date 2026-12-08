import { escapeHtml as h } from './core.js';
import { safeJson } from './studio-model.js';
import { regexScript, getPath, initialTree, stageFor } from './mvu.js';

const colors = { ink: ['#171c26', '#d6bb85', '#f4eee3'], jade: ['#142b28', '#9cd8be', '#eef6ef'], rose: ['#30212d', '#e6b1c5', '#fff0f7'] };
export function validateStatus(p) {
    const s = p.status;
    if (!['none', 'text', 'panel', 'combined'].includes(s.mode)) throw new Error('状态栏模式无效。');
    if (s.mode === 'none') return;
    if (!Array.isArray(s.fields) || !s.fields.length || s.fields.length > 30) throw new Error('状态栏需要 1～30 个字段。');
    for (const f of s.fields) {
        if (!f.label?.trim()) throw new Error('状态栏字段缺少名称。');
        if (p.mvu.enabled && !p.mvu.variables.some(v => v.path === f.path)) throw new Error(`状态栏「${f.label}」没有绑定已声明的 MVU 变量。`);
    }
}
// Runs only as our own frontend; dynamic values always go through textContent.
export function statusRuntime(config) {
    const root = document.querySelector('#cw-state');
    const values = document.querySelectorAll('[data-field]');
    const read = (tree, path) => path.split('.').reduce((o, k) => o && Object.hasOwn(o, k) ? o[k] : undefined, tree);
    const display = value => value === undefined ? '尚未初始化' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    let waiting;
    async function refresh() {
        try {
            const id = getCurrentMessageId();
            const message = getChatMessages(id)[0]?.message || '';
            let tree;
            if (config.mvu) {
                if (typeof Mvu === 'undefined') { root.dataset.pending = 'true'; return; }
                tree = Mvu.getMvuData({ type: 'message', message_id: id })?.stat_data;
                if (!tree) { root.dataset.pending = 'true'; return; }
            }
            root.dataset.pending = 'false';
            values.forEach((el, i) => {
                const field = config.fields[i];
                const value = config.mvu ? read(tree, field.path) : message.match(new RegExp('<s' + (i + 1) + '>([^<>\\r\\n]*)<\\/s' + (i + 1) + '>'))?.[1];
                el.textContent = display(value);
                const def = config.variables.find(v => v.path === field.path);
                const stage = def?.stages?.find(s => typeof value === 'number' && value >= s.min && value < s.max);
                const tag = el.parentElement.querySelector('.stage'); if (tag) tag.textContent = stage ? stage.label : '';
            });
            if (config.combined) {
                const story = message.replace(/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/gi, '').replace(/<cw_status>[\s\S]*?<\/cw_status>/gi, '').replace(/<StatusPlaceHolderImpl\s*\/?>/gi, '');
                document.querySelector('#cw-story').textContent = story.trim();
            }
        } catch (error) { document.querySelector('#cw-help').textContent = '状态读取失败：' + error.message; }
    }
    document.querySelectorAll('[data-choice]').forEach((node, i) => node.addEventListener('click', () => {
        const input = parent.document.querySelector('#send_textarea');
        if (input) { input.value = (input.value ? input.value + '\n' : '') + config.actions[i]; input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); }
    }));
    refresh();
    // Re-read this message after writes and swipes; polling never reads the latest message instead.
    waiting = setInterval(refresh, 1000);
    window.addEventListener('pagehide', () => clearInterval(waiting), { once: true });
    if (config.mvu && typeof waitGlobalInitialized === 'function') waitGlobalInitialized('Mvu').then(() => refresh());
}
export function statusHtml(p, preview = false, data) {
    validateStatus(p);
    const s = p.status, c = colors[s.theme] || colors.ink;
    const tree = p.mvu.enabled ? data || initialTree(p.mvu.variables) : null;
    const cells = s.fields.map((f, i) => {
        const v = p.mvu.variables.find(v => v.path === f.path);
        const value = preview ? (p.mvu.enabled ? getPath(tree, f.path) : f.example) : '等待初始化';
        return `<div class="cell"><small>${h(f.group || '状态')} · ${h(f.label)}</small><strong data-field="${i}">${h(typeof value === 'object' ? JSON.stringify(value) : String(value ?? '待更新'))}</strong><span class="stage">${h(v ? stageFor(v, value)?.label || '' : '')}</span></div>`;
    }).join('');
    const config = { mvu: p.mvu.enabled, fields: s.fields, variables: p.mvu.variables, actions: s.actions, combined: s.mode === 'combined' };
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
*{box-sizing:border-box}body{margin:0;background:transparent;color:${c[2]};font:15px/1.75 system-ui,sans-serif}#cw-state{background:${c[0]};border:1px solid ${c[1]}55;border-radius:16px;padding:20px}h3{font-size:17px;color:${c[1]};margin:0 0 12px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:14px}.cell{border-top:1px solid ${c[1]}33;padding:8px 0;min-width:0}.cell small{color:${c[1]}}strong{display:block;font-weight:400;overflow-wrap:anywhere}.stage{font-size:12px;color:${c[1]}}#cw-story{white-space:pre-wrap;margin-bottom:20px;overflow-wrap:anywhere}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}button{background:transparent;border:1px solid ${c[1]}66;border-radius:9px;color:${c[2]};padding:9px 12px;cursor:pointer;min-height:42px}button:focus-visible{outline:2px solid ${c[1]}}#cw-help{font-size:12px;opacity:.65;margin-top:10px}#cw-state[data-pending=true] #cw-help:before{content:'等待酒馆助手 / MVU 初始化。'}${s.mode === 'text' ? '.grid{display:block}.cell{display:flex;gap:12px;border:0;padding:3px 0}#cw-state{border:0;padding:12px}' : ''}
</style></head><body><section id="cw-state"><h3>${h(s.title)}</h3>${s.mode === 'combined' ? '<article id="cw-story">' + (preview ? '雨声渐密，她把书签夹回书页，抬头望向门口。\n“进来吧，外面冷。”' : '') + '</article>' : ''}<div class="grid">${cells}</div><div class="actions">${s.actions.map((a, i) => `<button type="button" data-choice="${i}">${h(a)}</button>`).join('')}</div><p id="cw-help">${preview ? '示例预览' : '点击行动只填入输入框，由你决定何时发送。'}</p></section>${preview ? '' : `<script>(${statusRuntime.toString()})(JSON.parse(decodeURIComponent(${safeJson(encodeURIComponent(JSON.stringify(config)))})));</script>`}</body></html>`;
}
export function statusAssets(p) {
    validateStatus(p);
    if (p.status.mode === 'none') return { regex: [], html: '', preview: '', instruction: '', sample: '' };
    const s = p.status;
    const sample = '<cw_status>\n' + s.fields.map((f, i) => `<s${i + 1}>${String(f.example || '待更新').replace(/[<>\r\n]/g, ' ')}</s${i + 1}>`).join('\n') + '\n</cw_status>';
    const instruction = p.mvu.enabled ? '' : `每轮角色回复正文后附一个状态块，标签和顺序固定；字段值使用不含尖括号的单行纯文本。按剧情更新，不代替用户行动或决定内心。\n${sample}\n${s.fields.map((f, i) => `s${i + 1}：${f.group || '状态'}/${f.label}；${f.rule || '随剧情更新。'}`).join('\n')}`;
    let html, regex;
    if (!p.mvu.enabled && s.mode !== 'combined') {
        // Plain ST works without Tavern Helper. No model-generated script is executed.
        const c = colors[s.theme] || colors.ink;
        const label = x => h(x).replace(/\$/g, '&#36;').replace(/\{/g, '&#123;');
        const pattern = '<cw_status>\\s*' + s.fields.map((_, i) => `<s${i + 1}>([^<>\\r\\n]*)<\\/s${i + 1}>\\s*`).join('') + '<\\/cw_status>';
        html = `<div class="cw-status-card" style="background:${c[0]};color:${c[2]};padding:18px;border:1px solid ${c[1]}66;border-radius:14px;line-height:1.7"><b style="color:${c[1]}">${label(s.title)}</b>${s.fields.map((f, i) => `<div style="padding:6px 0"><span style="color:${c[1]}">${label(f.group || '状态')} · ${label(f.label)}</span>${s.mode === 'text' ? '：' : '<br>'}$${i + 1}</div>`).join('')}</div>`;
        regex = [regexScript('工坊 · 状态栏', `/${pattern}/g`, html)];
    } else {
        html = statusHtml(p);
        const pattern = s.mode === 'combined' ? '/^[\\s\\S]+$/' : '/<StatusPlaceHolderImpl\\s*\\/?>/gi';
        // ST expands $N and {{macros}} in replacements, so protect literal content in the frontend.
        const protectedHtml = html.replace(/\$(?=\d|<)/g, '&#36;').replace(/\{\{/g, '&#123;&#123;');
        regex = [regexScript('工坊 · 酒馆助手状态界面', pattern, '\n```html\n' + protectedHtml + '\n```\n')];
    }
    return { regex, html, preview: statusHtml(p, true), instruction, sample: p.mvu.enabled ? '<StatusPlaceHolderImpl/>' : sample, needsHelper: p.mvu.enabled || s.mode === 'combined' };
}
