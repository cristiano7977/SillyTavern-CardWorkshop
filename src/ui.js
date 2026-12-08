import { CATEGORIES, POSITIONS, CHARACTER_FIELDS, clone, newProject, readProject, list, categoryLabel, escapeHtml as h, buildStatusAssets, toCard, toWorldInfo, auditProject, parseModelJson } from './core.js';
import { generateProject, applyResponse, makePlan } from './generator.js';
import { context, generate, download, importToTavern, ensureHostIdle } from './adapter.js';

const KEY = 'card_workshop';
let instance;
const button = (action, text, cls = '', extra = '') => `<button type="button" data-action="${action}" class="cw-button ${cls}" ${extra}>${text}</button>`;
const options = (items, selected) => items.map(([value, label]) => `<option value="${h(String(value))}" ${String(selected) === String(value) ? 'selected' : ''}>${h(label)}</option>`).join('');
const input = (name, label, value, { area = false, hint = '', type = 'text', attrs = '' } = {}) => `<label class="cw-field"><span>${label}</span>${area ? `<textarea data-bind="${name}" ${attrs}>${h(String(value))}</textarea>` : `<input data-bind="${name}" type="${type}" value="${h(String(value))}" ${attrs}>`}${hint ? `<small>${hint}</small>` : ''}</label>`;

export function openWorkshop() {
    if (!instance) instance = new Workshop();
    instance.open();
}

class Workshop {
    constructor() {
        this.ctx = context();
        this.settings = this.ctx.extensionSettings[KEY] ||= {};
        this.project = newProject();
        this.previous = this.settings.previous || null;
        this.rawResult = this.settings.rawResult || null;
        this.tab = 'plan';
        this.busy = false;
        this.cancelled = false;
        this.notice = '草稿自动保存到当前酒馆账号。';
        if (this.settings.project) {
            try { this.project = readProject(this.settings.project); }
            catch { this.notice = '旧草稿无法读取，已保留恢复副本；可在交付页下载，避免丢失。'; this.settings.recovery = clone(this.settings.project); }
        }
        this.dialog = document.createElement('dialog');
        this.dialog.id = 'cw-dialog';
        this.dialog.setAttribute('aria-labelledby', 'cw-heading');
        this.dialog.addEventListener('click', event => this.click(event));
        this.dialog.addEventListener('input', event => this.edit(event));
        this.dialog.addEventListener('change', event => this.change(event));
        this.dialog.addEventListener('cancel', event => { if (this.busy) { event.preventDefault(); this.setNotice('生成进行中。可先停止后续步骤，当前请求结束后即可关闭。'); } });
        this.dialog.addEventListener('close', () => this.save());
        this.dialog.addEventListener('keydown', event => {
            if (event.target.matches('[role="tab"]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const tabs = [...this.dialog.querySelectorAll('[role="tab"]')];
                let index = tabs.indexOf(event.target);
                index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                this.tab = tabs[index].dataset.tab;
                this.render();
                this.dialog.querySelector('[aria-selected="true"]').focus();
            }
        });
        document.body.append(this.dialog);
    }

    open() {
        if (this.dialog.open) return;
        this.render();
        this.dialog.showModal();
    }

    save() {
        this.settings.project = clone(this.project);
        this.settings.previous = this.previous;
        this.settings.rawResult = this.rawResult;
        this.ctx.saveSettingsDebounced();
    }

    checkpoint() { this.previous = clone(this.project); }

    setNotice(message, error = false) {
        this.notice = message;
        const node = this.dialog.querySelector('#cw-notice');
        if (node) { node.textContent = message; node.dataset.error = String(error); }
    }

    render() {
        const p = this.project;
        const tabs = [['plan', '制作计划'], ['character', '角色人设'], ['world', `世界书 · ${p.entries.length}`], ['status', '状态栏'], ['export', '检查与交付']];
        this.dialog.innerHTML = `<div class="cw-shell">
            <header class="cw-header"><div><div class="cw-eyebrow">CARD WORKSHOP <span>0.1</span></div><h2 id="cw-heading">角色卡工坊</h2><p>把一个念头，写成可以走进去的世界。</p></div>${button('close', '关闭', 'cw-quiet', 'aria-label="关闭角色卡工坊"')}</header>
            <div class="cw-layout" data-view="${this.tab}"><aside class="cw-brief"><div class="cw-section-heading"><span class="cw-step">01</span><h3>从你的想法开始</h3></div>
                ${input('brief.idea', '创作想法', p.brief.idea, { area: true, attrs: 'rows="7" placeholder="例如：一座海边小城，一位只在雨天营业的旧书店老板。温和克制，似乎知道用户失踪多年的姐姐去了哪里……"' })}
                <div class="cw-pair">${input('brief.genre', '题材', p.brief.genre)}${input('brief.tone', '文风', p.brief.tone)}</div>
                ${input('brief.userRole', '用户扮演什么身份', p.brief.userRole, { attrs: 'placeholder="留空则由模型设计"' })}
                <details><summary>设定边界与生成参数</summary><div class="cw-details-body">
                    ${input('brief.constraints', '必须保留 / 不希望出现', p.brief.constraints, { area: true, attrs: 'rows="3"' })}
                    <div class="cw-pair">${input('brief.count', '世界书目标条数', p.brief.count, { type: 'number', attrs: 'min="1" max="40"' })}${input('brief.responseLength', '每次输出上限', p.brief.responseLength, { type: 'number', attrs: 'min="1024" max="16384" step="1024"', hint: 'Token，受模型上限约束' })}</div>
                </div></details>
                ${input('brief.revision', '本次修改要求', p.brief.revision, { area: true, attrs: 'rows="3" placeholder="例如：减少神秘感，更突出日常相处。单独润色时也会参考。"' })}
                ${button('generate-full', '生成整套角色卡', 'cw-primary cw-wide')}
                <p class="cw-hint">使用酒馆当前模型连接。整套生成会更新人设、替换世界书，并设计状态栏。可撤回到操作前草稿。</p>
                <div class="cw-small-actions">${button('undo', '撤回上次操作', 'cw-quiet', !this.previous ? 'disabled' : '')}${button('backup', '备份工程', 'cw-quiet')}</div>
            </aside><main class="cw-workspace"><nav class="cw-tabs" role="tablist" aria-label="制作步骤">${tabs.map(([id, label]) => `<button type="button" role="tab" id="cw-tab-${id}" data-tab="${id}" aria-controls="cw-panel" aria-selected="${this.tab === id}" tabindex="${this.tab === id ? 0 : -1}">${label}</button>`).join('')}</nav>
                <section id="cw-panel" role="tabpanel" aria-labelledby="cw-tab-${this.tab}" tabindex="0">${this.renderPanel()}</section>
            </main></div>
            <footer class="cw-footer"><div><p id="cw-notice" role="status" aria-live="polite">${h(this.notice)}</p><progress id="cw-progress" max="1" value="0" hidden aria-label="生成进度"></progress></div>${button('cancel', '停止后续步骤', 'cw-quiet', 'hidden')}</footer>
        </div>`;
        this.applyBusy();
        if (this.progress && this.busy) {
            const progress = this.dialog.querySelector('#cw-progress');
            progress.max = this.progress.total; progress.value = this.progress.index - 1;
        }
        this.updatePreview();
    }

    renderPanel() {
        const p = this.project;
        if (this.tab === 'plan') return `<div class="cw-section-heading"><span class="cw-step">02</span><h3>这个世界，需要哪些细节</h3></div><p class="cw-intro">勾选需要的类别。每个类别都有明确用途，也能继续扩充多位 NPC、多处地点和多条支线。</p>
            <div class="cw-category-grid">${CATEGORIES.map(c => `<label class="cw-category"><input type="checkbox" data-category="${c.id}" ${p.brief.categories.includes(c.id) ? 'checked' : ''}><span><strong>${c.label}</strong><small>${c.hint}</small><em>${c.constant ? '默认蓝灯 · 常驻基础设定' : '默认绿灯 · 关键词触发'}</em></span></label>`).join('')}</div>
            <div class="cw-note"><strong>整套会生成什么</strong><p>完整人设、性格摘要、故事场景、示例对话、首条与备选开场白、分类世界书，以及配套状态栏。各部分生成后都可以编辑。</p><p>背景和核心规则各生成一条，其余数量分给具体人物与设定。至少覆盖每个已选类别；只选基础类别时不会重复凑数。</p></div>
            <div class="cw-toolbar">${button('example', '填入一个创作示例', 'cw-quiet')}${button('new', '新建空白工程', 'cw-quiet')}</div>`;
        if (this.tab === 'character') return `<div class="cw-panel-top"><div><h3>让角色有自己的声音</h3><p>核心人设放在卡片里，按需调用的细节放进世界书。</p></div>${button('generate-character', '生成 / 润色人设')}</div>
            ${CHARACTER_FIELDS.map(([key, label, hint]) => input(`character.${key}`, label, Array.isArray(p.character[key]) ? p.character[key].join(key === 'tags' ? '，' : '\n\n---\n\n') : p.character[key], { area: !['name', 'tags', 'creator', 'character_version'].includes(key), hint, attrs: key === 'description' ? 'rows="12"' : key === 'first_mes' ? 'rows="7"' : 'rows="4"' })).join('')}`;
        if (this.tab === 'world') return `<div class="cw-panel-top"><div><h3>一条设定，一个入口</h3><p>蓝灯常驻；绿灯由关键词触发。指定深度仅在 @D 生效。</p></div></div><div class="cw-toolbar">${button('generate-world', '按计划追加世界书')}${button('add-entry', '手动添加', 'cw-quiet')}</div>
            <div class="cw-legend"><span class="cw-light cw-blue">蓝灯 · 常驻</span><span class="cw-light cw-green">绿灯 · 关键词</span><span>核心设定用少量蓝灯，详细设定按需触发。</span></div>
            ${p.entries.length ? p.entries.map((e, index) => this.entryEditor(e, index)).join('') : '<div class="cw-empty"><span>还没有世界书条目</span><p>先在制作计划里选类别，再生成或手动添加。</p></div>'}`;
        if (this.tab === 'status') return `<div class="cw-panel-top"><div><h3>把此刻的变化，留在对话里</h3><p>字段会编译成相互匹配的输出协议、正则和 HTML。</p></div>${button('generate-status', '设计状态栏')}</div>
            <label class="cw-check"><input type="checkbox" data-bind="status.enabled" ${p.status.enabled ? 'checked' : ''}>随角色卡附带状态栏</label>
            <div class="cw-pair">${input('status.title', '状态栏标题', p.status.title)}<label class="cw-field"><span>配色</span><select data-bind="status.theme">${options([['ink', '墨夜 · 金'], ['jade', '青玉 · 绿'], ['rose', '烟玫 · 粉']], p.status.theme)}</select></label></div>
            ${p.status.fields.map((f, i) => `<div class="cw-status-field"><div class="cw-pair">${input(`status.fields.${i}.label`, '字段名称', f.label)}${input(`status.fields.${i}.example`, '开场初值', f.example)}</div>${input(`status.fields.${i}.rule`, '更新规则', f.rule)}${button('remove-field', '移除此字段', 'cw-quiet', `data-index="${i}" ${p.status.fields.length <= 1 ? 'disabled' : ''}`)}</div>`).join('')}
            ${button('add-field', '添加字段', 'cw-quiet', p.status.fields.length >= 8 ? 'disabled' : '')}
            <h4>实时预览</h4><iframe id="cw-preview" sandbox="" title="状态栏预览" referrerpolicy="no-referrer"></iframe>
            <p class="cw-hint">数值由模型按剧情更新。此版本不依赖酒馆助手，也不包含 MVU 自动变量系统。局部正则需在导入后允许使用。</p>
            <details><summary>查看输出协议、正则与 HTML</summary><div class="cw-details-body"><label class="cw-field"><span>模型输出示例</span><textarea id="cw-sample" readonly rows="9"></textarea></label><label class="cw-field"><span>匹配正则</span><textarea id="cw-regex" readonly rows="3"></textarea></label><label class="cw-field"><span>替换 HTML</span><textarea id="cw-html" readonly rows="7"></textarea></label></div></details>`;
        const issues = auditProject(p);
        return `<div class="cw-panel-top"><div><h3>从草稿，到一张可玩的卡</h3><p>所有导出均取当前编辑内容。导入酒馆会新建角色及配套世界书。</p></div></div>
            <div class="cw-metrics"><div><strong>${p.character.name ? '01' : '00'}</strong><span>主角</span></div><div><strong>${String(p.entries.length).padStart(2, '0')}</strong><span>世界书条目</span></div><div><strong>${p.status.enabled ? p.status.fields.length : '—'}</strong><span>状态字段</span></div></div>
            <div class="cw-audit">${issues.length ? issues.map(x => `<p data-level="${x.level}"><b>${{ error: '需修正', warning: '建议', info: '提示' }[x.level]}</b>${h(x.message)}</p>`).join('') : '<p>结构检查通过，可以导出。</p>'}</div>
            <div class="cw-toolbar">${button('import', '一键导入酒馆', 'cw-primary', issues.some(x => x.level === 'error') ? 'disabled' : '')}${button('export-card', '角色卡 JSON')}${button('export-world', '世界书 JSON')}</div>
            <div class="cw-toolbar">${button('export-regex', '状态栏正则 JSON', 'cw-quiet')}${button('export-html', '状态栏 HTML', 'cw-quiet')}${button('export-protocol', '状态栏输出协议', 'cw-quiet')}</div>
            <div class="cw-note"><strong>导入后</strong><p>在角色列表找到新角色。世界书会自动绑定；在酒馆的正则扩展中允许该角色的局部正则后，状态栏才会渲染。之后可用酒馆自身的头像上传与 PNG 导出功能制作图片卡。</p><p>世界书的实际激活还受酒馆扫描深度、预算和全局设置影响。结构检查不会自动证明剧情事实无矛盾，请检查模型补充的设定。</p></div>
            <h4>草稿与备份</h4><div class="cw-toolbar">${button('backup', '导出工程备份', 'cw-quiet')}${button('restore', '载入工程备份', 'cw-quiet')}${this.settings.recovery ? button('recovery', '下载旧草稿恢复副本', 'cw-quiet') : ''}<input id="cw-file" type="file" accept=".json,application/json" hidden></div>
            <details><summary>模型原始结果与手动修复</summary><div class="cw-details-body"><p class="cw-hint">这里只保留最后一次响应。若 JSON 格式错误，可直接修正后应用到对应步骤；不会自动重新发送请求。</p><textarea id="cw-raw" rows="14" aria-label="模型原始结果">${h(this.rawResult?.raw || '')}</textarea><div class="cw-toolbar">${button('apply-raw', '应用修正后的结果', 'cw-quiet', !this.rawResult ? 'disabled' : '')}${button('download-raw', '下载原始结果', 'cw-quiet', !this.rawResult ? 'disabled' : '')}</div></div></details>`;
    }

    entryEditor(e, index) {
        const prefix = `entries.${index}`;
        return `<details class="cw-entry" data-entry="${index}"><summary><span class="cw-light ${e.constant ? 'cw-blue' : 'cw-green'}" data-entry-light>${e.constant ? '蓝灯' : '绿灯'}</span><span data-entry-title>${h(e.title || '未命名条目')}</span><small>${categoryLabel(e.category)}</small></summary><div class="cw-entry-body">
            <div class="cw-pair">${input(`${prefix}.title`, '条目名称', e.title)}<label class="cw-field"><span>内容类别</span><select data-bind="${prefix}.category">${options(CATEGORIES.map(c => [c.id, c.label]), e.category)}</select></label></div>
            <div class="cw-pair"><label class="cw-field"><span>触发方式</span><select data-bind="${prefix}.constant">${options([['true', '蓝灯 · 常驻'], ['false', '绿灯 · 关键词']], e.constant)}</select></label><label class="cw-check"><input type="checkbox" data-bind="${prefix}.enabled" ${e.enabled ? 'checked' : ''}>启用本条</label></div>
            ${input(`${prefix}.keys`, '主关键词', e.keys.join('，'), { hint: '逗号分隔；绿灯至少一个。使用具体名称，避免过于宽泛。' })}
            ${input(`${prefix}.secondaryKeys`, '辅助关键词（可选）', e.secondaryKeys.join('，'))}
            <label class="cw-field"><span>辅助关键词逻辑</span><select data-bind="${prefix}.selectiveLogic">${options([[0, 'AND ANY · 命中任一辅助词'], [1, 'NOT ALL · 不全部命中辅助词'], [2, 'NOT ANY · 不命中任何辅助词'], [3, 'AND ALL · 命中全部辅助词']], e.selectiveLogic)}</select></label>
            <label class="cw-field"><span>插入位置</span><select data-bind="${prefix}.position">${options(POSITIONS.map(x => [x.value, x.label]), e.position)}</select></label>
            <div class="cw-pair">${input(`${prefix}.depth`, '聊天深度（仅 @D）', e.depth, { type: 'number', attrs: 'min="0" max="100"' })}<label class="cw-field"><span>消息角色（仅 @D）</span><select data-bind="${prefix}.role">${options([[0, 'System'], [1, 'User'], [2, 'Assistant']], e.role)}</select></label></div>
            <div class="cw-pair">${input(`${prefix}.order`, '插入顺序', e.order, { type: 'number', attrs: 'min="0" max="10000"' })}${input(`${prefix}.probability`, '触发概率 %', e.probability, { type: 'number', attrs: 'min="0" max="100"' })}</div>
            ${input(`${prefix}.content`, '条目内容', e.content, { area: true, attrs: 'rows="9"' })}
            <div class="cw-toolbar">${button('polish-entry', '润色此条', '', `data-index="${index}"`)}${button('duplicate-entry', '复制', 'cw-quiet', `data-index="${index}"`)}${button('delete-entry', '删除', 'cw-quiet', `data-index="${index}"`)}</div>
        </div></details>`;
    }

    updatePreview() {
        if (this.tab !== 'status') return;
        try {
            const assets = buildStatusAssets(this.project.status);
            const frame = this.dialog.querySelector('#cw-preview');
            frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font:14px system-ui;background:transparent}</style></head><body>${assets.preview}</body></html>`;
            frame.style.height = `${100 + this.project.status.fields.length * 65}px`;
            this.dialog.querySelector('#cw-sample').value = assets.sample;
            this.dialog.querySelector('#cw-regex').value = assets.regex.findRegex;
            this.dialog.querySelector('#cw-html').value = assets.html;
        } catch (error) { this.setNotice(error.message, true); }
    }

    edit(event) {
        if (this.busy) return;
        const node = event.target;
        if (node.matches('[data-category]')) {
            this.project.brief.categories = [...this.dialog.querySelectorAll('[data-category]:checked')].map(x => x.dataset.category);
        } else if (node.dataset.bind) {
            const path = node.dataset.bind.split('.');
            const key = path.pop();
            let parent = this.project;
            for (const part of path) parent = parent[part];
            let value = node.type === 'checkbox' ? node.checked : node.value;
            if (['keys', 'secondaryKeys', 'tags'].includes(key)) value = list(value);
            if (key === 'alternate_greetings') value = node.value.split(/^\s*---\s*$/m).map(x => x.trim()).filter(Boolean);
            if (key === 'constant') value = value === 'true';
            if (node.type === 'number' || ['position', 'role', 'selectiveLogic'].includes(key)) value = Math.min(Number(node.max || Infinity), Math.max(Number(node.min || 0), Number(value) || 0));
            parent[key] = value;
            const entry = node.closest('[data-entry]');
            if (entry && ['title', 'constant'].includes(key)) {
                const data = this.project.entries[entry.dataset.entry];
                entry.querySelector('[data-entry-title]').textContent = data.title || '未命名条目';
                const light = entry.querySelector('[data-entry-light]');
                light.textContent = data.constant ? '蓝灯' : '绿灯';
                light.className = `cw-light ${data.constant ? 'cw-blue' : 'cw-green'}`;
            }
            if (path[0] === 'status') this.updatePreview();
        } else if (node.id === 'cw-raw' && this.rawResult) this.rawResult.raw = node.value;
        else return;
        this.save();
    }

    async change(event) {
        if (event.target.id !== 'cw-file' || this.busy) return;
        try {
            const file = event.target.files[0];
            if (!file) return;
            if (file.size > 5_000_000) throw new Error('工程文件不能超过 5 MB。');
            const restored = readProject(await file.text());
            this.checkpoint(); this.project = restored; this.rawResult = null; this.save(); this.render(); this.setNotice('工程已载入，可撤回到之前的草稿。');
        } catch (error) { this.setNotice(error.message, true); }
    }

    applyBusy() {
        for (const node of this.dialog.querySelectorAll('input, textarea, select, button')) {
            if (node.dataset.tab || node.dataset.action === 'cancel') continue;
            if (this.busy) { node.dataset.wasDisabled = String(node.disabled); node.disabled = true; }
            else if ('wasDisabled' in node.dataset) { node.disabled = node.dataset.wasDisabled === 'true'; delete node.dataset.wasDisabled; }
        }
        this.dialog.querySelector('[data-action="cancel"]').hidden = !this.busy || this.importing;
        this.dialog.querySelector('[data-action="cancel"]').disabled = this.cancelled;
        this.dialog.querySelector('#cw-progress').hidden = !this.busy || this.importing;
        this.dialog.querySelector('#cw-panel').setAttribute('aria-busy', String(this.busy));
    }

    async run(mode, entryId) {
        if (!this.project.brief.idea.trim()) throw new Error('先写一点创作想法，再开始生成。');
        if (['full', 'world'].includes(mode)) makePlan(this.project.brief);
        await ensureHostIdle();
        if (this.busy) return;
        this.checkpoint();
        this.busy = true; this.cancelled = false; this.applyBusy();
        try {
            const result = await generateProject({ project: this.project, mode, entryId, generate,
                cancelled: () => this.cancelled,
                onProgress: ({ index, total, label }) => {
                    this.progress = { index, total };
                    this.setNotice(`${index} / ${total} · ${label}，正在等待模型…`);
                    const progress = this.dialog.querySelector('#cw-progress'); progress.max = total; progress.value = index - 1;
                },
                onRaw: result => { this.rawResult = { ...result, applied: false }; this.save(); },
                onCheckpoint: project => { this.project = project; this.rawResult.applied = true; this.save(); },
            });
            this.project = result.project;
            this.notice = result.cancelled ? '已停止后续生成，保留已完成的步骤。' : '生成完成，草稿已保存。请检查各部分内容，再导入酒馆。';
            if (!result.cancelled) this.tab = { full: 'export', character: 'character', world: 'world', entry: 'world', status: 'status' }[mode];
        } catch (error) { this.notice = `${error.message} 已完成的步骤已保留，可在交付页检查原始结果。`; }
        finally { this.busy = false; this.cancelled = false; this.save(); this.render(); }
    }

    async click(event) {
        const tab = event.target.closest('[data-tab]');
        if (tab) { this.tab = tab.dataset.tab; this.render(); return; }
        const target = event.target.closest('[data-action]');
        if (!target || target.disabled) return;
        const action = target.dataset.action;
        if (action === 'cancel') { this.cancelled = true; target.disabled = true; this.setNotice('停止已标记。当前请求仍会完成并可能计费，其结果不应用；之后不再发送新请求。'); return; }
        if (this.busy) return;
        try {
            if (action === 'close') { this.dialog.close(); return; }
            if (action.startsWith('generate-')) { await this.run(action.slice(9)); return; }
            if (action === 'polish-entry') { await this.run('entry', this.project.entries[target.dataset.index].id); return; }
            if (action === 'undo' && this.previous) { const old = this.previous; this.previous = clone(this.project); this.project = readProject(old); this.save(); this.render(); this.setNotice('已恢复上一次操作前的草稿。'); return; }
            if (action === 'new') { this.checkpoint(); this.project = newProject(); this.rawResult = null; this.tab = 'plan'; }
            if (action === 'example') { this.checkpoint(); this.project.brief.idea = '海边小城的旧书店老板沈知遥，29 岁。温和克制，记性极好，只在雨天营业。用户为寻找失踪多年的姐姐回到故乡，意外发现姐姐的旧书信藏在店里。希望以日常相处推动缓慢的悬疑，角色有自己的生活和秘密，不全知、不替用户做决定。'; this.project.brief.genre = '现代都市 / 日常悬疑'; }
            if (action === 'add-entry') {
                if (this.project.entries.length >= 200) throw new Error('最多支持 200 条世界书。');
                this.checkpoint(); this.project.entries.push({ id: this.nextId(), category: 'npc', title: '新条目', content: '', keys: [], secondaryKeys: [], constant: false, enabled: true, position: 1, depth: 4, role: 0, order: 100, probability: 100, selectiveLogic: 0 });
            }
            if (action === 'delete-entry') { this.checkpoint(); this.project.entries.splice(Number(target.dataset.index), 1); }
            if (action === 'duplicate-entry') {
                if (this.project.entries.length >= 200) throw new Error('最多支持 200 条世界书。');
                this.checkpoint(); const copy = clone(this.project.entries[target.dataset.index]); copy.id = this.nextId(); copy.title += ' · 副本'; this.project.entries.push(copy);
            }
            if (action === 'add-field' && this.project.status.fields.length < 8) { this.checkpoint(); this.project.status.fields.push({ label: '新字段', example: '待更新', rule: '根据实际剧情更新。' }); }
            if (action === 'remove-field' && this.project.status.fields.length > 1) { this.checkpoint(); this.project.status.fields.splice(Number(target.dataset.index), 1); }
            const name = this.project.character.name || '未命名角色';
            if (action === 'backup') { download(`${name}-工坊工程.json`, this.project); return; }
            if (action === 'recovery') { download('工坊旧草稿恢复副本.json', this.settings.recovery); return; }
            if (action === 'restore') { this.dialog.querySelector('#cw-file').click(); return; }
            if (action === 'download-raw') { download(`${name}-模型原始结果.txt`, this.rawResult.raw, 'text/plain;charset=utf-8'); return; }
            if (action === 'apply-raw') {
                if (this.rawResult.applied) throw new Error('这次结果已经应用过，避免重复追加世界书。要继续修改，请直接编辑对应条目。');
                const result = applyResponse(this.project, this.rawResult.meta, parseModelJson(this.rawResult.raw));
                this.checkpoint(); this.project = result; this.rawResult.applied = true;
            }
            if (action.startsWith('export-')) {
                if (action === 'export-card') download(`${name}.json`, toCard(this.project));
                if (action === 'export-world') download(`${name}-世界书.json`, toWorldInfo(this.project));
                if (action === 'export-regex') download(`${name}-状态栏正则.json`, buildStatusAssets(this.project.status).regex);
                if (action === 'export-html') download(`${name}-状态栏.html`, buildStatusAssets(this.project.status).html, 'text/html;charset=utf-8');
                if (action === 'export-protocol') download(`${name}-状态栏输出协议.txt`, buildStatusAssets(this.project.status).instruction, 'text/plain;charset=utf-8');
                this.setNotice('文件已交给浏览器下载。'); return;
            }
            if (action === 'import') {
                await ensureHostIdle();
                if (this.busy) return;
                this.busy = true; this.importing = true; this.applyBusy(); this.setNotice('正在新建世界书并导入角色…');
                try {
                    const result = await importToTavern(this.project);
                    this.notice = `已导入「${name}」。${result.worldName ? '世界书已绑定。' : ''}${this.project.status.enabled ? '请在正则扩展中允许此角色的局部正则。' : ''}${result.warnings.join(' ')}`;
                } finally { this.busy = false; this.importing = false; this.render(); }
                return;
            }
            this.save(); this.render();
        } catch (error) { this.setNotice(error.message || String(error), true); }
    }

    nextId() { return Math.max(-1, ...this.project.entries.map(e => e.id)) + 1; }
}
