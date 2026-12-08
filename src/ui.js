import { clone, list, escapeHtml as h, POSITIONS } from './core.js';
import { TEMPLATES, GENRES, STYLES, POVS, STARTERS, getTemplate } from './templates.js';
import { newStudioProject, readStudioProject, uid, activeRevision, revisionText, addRevision, acceptPending, contentCounts } from './studio-model.js';
import { generateStudio, parseStudioResult } from './studio-generator.js';
import { compileCard, compileWorld, auditStudio, fromCharacterCard, readCardFile } from './studio-export.js';
import { statusAssets } from './status.js';
import { mvuAssets, simulateUpdate, updateBlock, validateVariables } from './mvu.js';
import { context, generate, download, importToTavern, ensureHostIdle } from './adapter.js';

const KEY = 'card_workshop';
let instance;
const btn = (action, label, cls = '', attrs = '') => `<button type="button" class="cw-button ${cls}" data-action="${action}" ${attrs}>${label}</button>`;
const opts = (items, value) => items.map(item => { const [v, label] = Array.isArray(item) ? item : [item, item]; return `<option value="${h(String(v))}" ${String(value) === String(v) ? 'selected' : ''}>${h(label)}</option>`; }).join('');
const field = (path, label, value = '', { area = false, type = 'text', attrs = '', hint = '', codec = '' } = {}) => `<label class="cw-field"><span>${h(label)}</span>${area ? `<textarea data-bind="${path}" ${codec ? `data-codec="${codec}"` : ''} ${attrs}>${h(String(value ?? ''))}</textarea>` : `<input data-bind="${path}" type="${type}" value="${h(String(value ?? ''))}" ${codec ? `data-codec="${codec}"` : ''} ${attrs}>`}${hint ? `<small>${h(hint)}</small>` : ''}</label>`;
const select = (path, label, values, value, attrs = '') => `<label class="cw-field"><span>${h(label)}</span><select data-bind="${path}" ${attrs}>${opts(values, value)}</select></label>`;
const check = (path, label, value) => `<label class="cw-check"><input type="checkbox" data-bind="${path}" ${value ? 'checked' : ''}><span>${h(label)}</span></label>`;
const note = text => `<p class="cw-hint">${h(text)}</p>`;
const card = (title, body) => `<section class="cw-card"><h3>${h(title)}</h3>${body}</section>`;
const json = value => JSON.stringify(value, null, 2);

export function openWorkshop() { if (!instance) instance = new Workshop(); instance.open(); }
class Workshop {
    constructor() {
        this.ctx = context(); this.settings = this.ctx.extensionSettings[KEY] ||= {};
        this.project = newStudioProject(); this.previous = this.settings.previous || null;
        this.drafts = this.settings.drafts || {}; this.tab = 'create'; this.selected = ''; this.busy = false; this.cancelled = false;
        this.notice = '先选一个模块。从讨论到定稿，每一步都留得下来。';
        this.simulation = ''; this.simulationResult = ''; this.variableProposal = null;
        if (this.settings.project) {
            try {
                if (this.settings.project.version === 1) this.settings.recovery = clone(this.settings.project);
                this.project = readStudioProject(this.settings.project);
            } catch (e) { this.settings.recovery = clone(this.settings.project); this.notice = `草稿读取失败，恢复副本已保留：${e.message}`; }
        }
        this.dialog = document.createElement('dialog'); this.dialog.id = 'cw-dialog'; this.dialog.setAttribute('aria-labelledby', 'cw-heading');
        this.dialog.addEventListener('click', e => this.click(e));
        this.dialog.addEventListener('input', e => this.edit(e));
        this.dialog.addEventListener('change', e => this.change(e));
        this.dialog.addEventListener('close', () => this.save());
        this.dialog.addEventListener('keydown', e => {
            if (e.target.matches('[role=tab]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault(); const tabs = [...this.dialog.querySelectorAll('[role=tab]')], i = tabs.indexOf(e.target);
                const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
                this.tab = tabs[next].dataset.tab; this.render(); this.dialog.querySelector('[aria-selected=true]').focus();
            }
        });
        document.body.append(this.dialog);
    }
    open() { if (!this.dialog.open) { this.render(); this.dialog.showModal(); } }
    save() { this.settings.project = clone(this.project); this.settings.previous = this.previous; this.settings.drafts = clone(this.drafts); this.ctx.saveSettingsDebounced(); }
    checkpoint() { this.previous = clone(this.project); }
    setNotice(text, error = false) { this.notice = text; const el = this.dialog.querySelector('#cw-notice'); if (el) { el.textContent = text; el.dataset.error = String(error); } }
    asset() { return this.project.assets.find(a => a.id === this.selected); }
    draftKey() { const a = this.asset(); return a ? `${a.id}:${a.selected}` : ''; }
    draft() { const a = this.asset(); return a ? this.drafts[this.draftKey()] ||= clone(activeRevision(a)) : null; }
    render() {
        const p = this.project;
        const tabs = [['create', '创作台'], ['library', `成果库 ${p.assets.length}`], ['status', '状态栏'], ['mvu', 'MVU 变量'], ['export', '组卡与交付']];
        this.dialog.innerHTML = `<div class="cw-shell"><header class="cw-header"><div><div class="cw-eyebrow">CARD WORKSHOP <span>02</span></div><h2 id="cw-heading">角色卡工坊</h2><p>写下设定，慢慢把他们变成鲜活的人。</p></div><div class="cw-actions">${btn('backup', '备份', 'cw-quiet')}${btn('close', '关闭', 'cw-quiet')}</div></header>
        <nav class="cw-tabs" role="tablist" aria-label="工坊页面">${tabs.map(([id, label]) => `<button type="button" role="tab" id="cw-tab-${id}" data-tab="${id}" aria-controls="cw-panel" aria-selected="${this.tab === id}" tabindex="${this.tab === id ? 0 : -1}">${label}</button>`).join('')}</nav>
        <main id="cw-panel" role="tabpanel" aria-labelledby="cw-tab-${this.tab}">${this.panel()}</main><footer class="cw-footer"><p id="cw-notice" role="status" aria-live="polite">${h(this.notice)}</p>${this.busy ? btn('cancel', '停止后续生成', 'cw-quiet') : '<span class="cw-save">草稿自动保存</span>'}</footer></div>`;
        if (this.busy) this.dialog.querySelectorAll('input,textarea,select,button[data-action]').forEach(el => { if (!['cancel', 'close', 'backup'].includes(el.dataset.action)) el.disabled = true; });
        const preview = this.dialog.querySelector('#cw-preview');
        if (preview) { try { preview.srcdoc = statusAssets(p).preview; } catch (e) { preview.srcdoc = '<p>' + h(e.message) + '</p>'; } }
    }
    panel() { return ({ create: () => this.createPanel(), library: () => this.libraryPanel(), status: () => this.statusPanel(), mvu: () => this.mvuPanel(), export: () => this.exportPanel() })[this.tab](); }
    createPanel() {
        const p = this.project, kind = p.composer.kind, t = getTemplate(kind), selected = p.assets.filter(a => a.kind === kind);
        return `<div class="cw-create-layout"><aside class="cw-sidebar">${card('创作底稿', `${field('project.title', '工程名称', p.title)}${field('project.brief.idea', '故事想法', p.brief.idea, { area: true, attrs: 'rows="5" placeholder="一座海边小城，一间只在雨天营业的旧书店……"' })}<div class="cw-pair">${select('project.brief.genre', '题材', GENRES, p.brief.genre)}${select('project.brief.style', '文风', STYLES.map(s => s[0]), p.brief.style)}</div>${select('project.brief.pov', '叙事视角', POVS, p.brief.pov)}${field('project.brief.userRole', '用户身份', p.brief.userRole)}<details><summary>约束、参考资料与生成参数</summary>${field('project.brief.constraints', '必须保留 / 不希望出现', p.brief.constraints, { area: true, attrs: 'rows="3"' })}${field('project.brief.knowledge', '作者资料 / 自定义文风', p.brief.knowledge, { area: true, attrs: 'rows="5"' })}${field('project.brief.responseLength', '每次输出上限（Token）', p.brief.responseLength, { type: 'number', attrs: 'min="1024" max="32768" step="1024"' })}${field('project.brief.contextLimit', '创作上下文上限（字符）', p.brief.contextLimit, { type: 'number', attrs: 'min="5000" max="500000" step="5000"' })}${note('沿用酒馆当前模型连接。详细主角建议输出上限 8192 或以上，最终受模型自身限制。')}</details>`)}${card('灵感抽屉', `<div class="cw-chips">${(STARTERS[kind] || ['完善与已有设定的联系，给出具体的日常细节', '为这里增加一个有原因、有后果的矛盾']).map((text, i) => btn('starter', h(text), 'cw-chip', `data-index="${i}"`)).join('')}</div>${btn('example', '填入书店示例', 'cw-quiet')}`)}</aside>
        <div class="cw-writing">${card('这次，先写哪一部分', `<div class="cw-module-grid">${TEMPLATES.map(x => `<button class="cw-module ${kind === x.id ? 'active' : ''}" type="button" data-kind="${x.id}"><small>${h(x.group)}</small><span>${h(x.label)}</span></button>`).join('')}</div><div class="cw-pair">${select('project.composer.target', '创作目标', [['', '新建一份成果'], ...selected.map(a => [a.id, `${activeRevision(a).title} · v${activeRevision(a).number}`])], p.composer.target)}${field('project.composer.count', '独立成果数量', p.composer.count, { type: 'number', attrs: 'min="1" max="5"', hint: '定向修改只生成一个新版本' })}</div>${field('project.composer.request', '给写卡助手的话', p.composer.request, { area: true, attrs: 'rows="4" placeholder="可以先聊想法，再生成。修改已有成果时，选好上方目标并说明改哪里。"' })}<div class="cw-actions">${btn('generate', p.composer.target ? '生成修订版本' : `生成${h(t.label)}`, 'cw-primary')}${btn('discuss', '先聊聊想法')}${btn('manual', '手写一份')}</div><details><summary>查看 / 调整本模块模板</summary><div class="cw-template">${t.fields.map(f => `<p><b>${h(f.label)}</b> ${h(f.guide)}</p>`).join('')}</div>${field(`project.templates.${kind}`, '补充模板要求', p.templates[kind] || '', { area: true, attrs: 'rows="4"', hint: '保存到当前工程，后续生成和修订都会使用。' })}</details>`)}
        ${this.pendingPanel()}${card('制作对话', `<div class="cw-conversation">${p.messages.length ? p.messages.slice(-30).map(m => `<article class="cw-message ${m.role}"><small>${m.role === 'user' ? '你' : '写卡助手'}</small><div>${h(m.content)}</div></article>`).join('') : '<div class="cw-empty">先聊人物动机、世界规则或故事走向，再把满意的想法写成独立成果。</div>'}</div>`)}${this.rawPanel()}</div></div>`;
    }
    pendingPanel() {
        const p = this.project;
        if (!p.pending.length) return '';
        return card(`待采用 · ${p.pending.length}`, p.pending.map(x => {
            const isVariables = x.mode === 'variables', a = p.assets.find(a => a.id === x.target);
            return `<details class="cw-proposal" ${p.pending.length === 1 ? 'open' : ''}><summary>${h(isVariables ? 'MVU 变量与状态栏方案' : x.value.title)}${a ? ` · 修订自 v${a.revisions.find(r => r.id === x.baseRevision)?.number || '?'}` : ' · 新成果'}</summary>${isVariables ? `<pre>${h(json(x.value))}</pre>` : `<div class="cw-compare">${a ? `<div><small>当前采用版本</small><pre>${h(revisionText(activeRevision(a), a.kind))}</pre></div>` : ''}<div><small>本次提案</small><pre>${h(revisionText(x.value, x.kind))}</pre></div></div>`}<div class="cw-actions">${btn('accept', '采用', 'cw-primary', `data-id="${x.id}"`)}${x.target ? btn('accept-copy', '另存为独立成果', '', `data-id="${x.id}"`) : ''}${btn('discard', '丢弃提案', 'cw-quiet', `data-id="${x.id}"`)}</div></details>`;
        }).join(''));
    }
    rawPanel() { const raw = this.project.raw; return raw ? card('保留的模型原文', `${note('输出被截断、格式错误或停止生成时，原文会留在这里。补齐 JSON 后重新解析，不需要再次调用模型。')}${field('project.raw.text', '原始结果', raw.text, { area: true, attrs: 'rows="10"' })}${btn('repair', '重新解析为待采用结果')}`) : ''; }
    libraryPanel() {
        const p = this.project, a = this.asset(), d = this.draft();
        return `<div class="cw-library-layout"><aside class="cw-library-list">${card('成果与版本', `${note('“组卡”决定是否导出；“上下文”决定下一次创作是否参考。每份成果只导出当前选中的版本。')}${p.assets.length ? p.assets.map((x, i) => `<article class="cw-asset ${a?.id === x.id ? 'active' : ''}"><button type="button" data-select="${x.id}"><small>${h(getTemplate(x.kind).label)} · v${activeRevision(x).number}</small><strong>${h(activeRevision(x).title)}</strong></button><div class="cw-actions">${check(`project.assets.${i}.include`, '组卡', x.include)}${check(`project.assets.${i}.context`, '上下文', x.context)}</div></article>`).join('') : '<div class="cw-empty">还没有采用的成果。可以去创作台生成，也可以手写。</div>'}`)}</aside><div>${a ? card(getTemplate(a.kind).label, `<div class="cw-actions">${select('selectedRevision', '查看 / 选用版本', a.revisions.map(r => [r.id, `v${r.number} · ${r.title}`]), a.selected)}${btn('revise', '让助手修改')}${btn('remove-asset', '移除成果', 'cw-quiet')}</div>${field('draft.title', '名称', d.title)}${field('draft.summary', '一句话摘要', d.summary)}${field('draft.aliases', '名称与别名', (d.aliases || []).join('，'), { codec: 'list', hint: '生成时用于建议关键词；已配置的世界书关键词由下方单独管理。' })}${d.content ? field('draft.content', '完整正文', d.content, { area: true, attrs: 'rows="18"' }) : getTemplate(a.kind).fields.map(f => field(`draft.fields.${f.key}`, f.label, d.fields?.[f.key] || '', { area: true, attrs: `rows="${f.key === 'opening' ? '12' : '5'}"` })).join('')}${a.kind === 'greeting' ? field('draft.greetingOverrides', 'MVU 开局差异（路径 → 值 JSON）', json(d.greetingOverrides || {}), { area: true, codec: 'json', attrs: 'rows="4"', hint: '例如 {"世界.地点":"钟楼"}。仅 MVU 模式生效，数值变化仍受保护规则约束。' }) : this.triggerPanel(a)}<div class="cw-sticky-actions">${btn('save-revision', '保存为新版本', 'cw-primary')}${btn('reset-draft', '恢复当前版本', 'cw-quiet')}${note('编辑内容会保存为草稿，点击“保存为新版本”后进入组卡。旧版本仍可随时选回。')}</div>`) : card('选一份成果继续打磨', '<div class="cw-empty">名称、结构化正文、历史版本和世界书触发配置都在这里。</div>')}${this.pendingPanel()}</div></div>`;
    }
    triggerPanel(a) {
        const i = this.project.assets.indexOf(a), base = `project.assets.${i}.trigger`, t = a.trigger;
        return `<details class="cw-trigger" open><summary>世界书触发配置（立即保存）</summary><div class="cw-pair">${select(`${base}.constant`, '激活方式', [['true', '蓝灯 · 常驻'], ['false', '绿灯 · 关键词']], t.constant, 'data-codec="boolean"')}${check(`${base}.enabled`, '启用条目', t.enabled)}</div>${field(`${base}.keys`, '主要关键词', t.keys.join('，'), { codec: 'list' })}${field(`${base}.secondaryKeys`, '辅助关键词', t.secondaryKeys.join('，'), { codec: 'list' })}<div class="cw-pair">${select(`${base}.selectiveLogic`, '辅助词逻辑', [[0, '与任一'], [1, '非全部'], [2, '非任一'], [3, '与全部']], t.selectiveLogic, 'data-codec="number"')}${select(`${base}.position`, '插入位置', POSITIONS.map(x => [x.value, x.label]), t.position, 'data-codec="number"')}</div><div class="cw-triple">${field(`${base}.depth`, '聊天深度（位置为深度时）', t.depth, { type: 'number', attrs: 'min="0" max="100"' })}${select(`${base}.role`, '深度消息角色', [[0, 'System'], [1, 'User'], [2, 'Assistant']], t.role, 'data-codec="number"')}${field(`${base}.order`, '插入顺序', t.order, { type: 'number' })}</div><div class="cw-pair">${field(`${base}.probability`, '触发概率 %', t.probability, { type: 'number', attrs: 'min="0" max="100"' })}${field(`${base}.scanDepth`, '扫描深度（留空沿用酒馆）', t.scanDepth ?? '', { type: 'number', codec: 'nullable-number' })}</div>${check(`${base}.preventRecursion`, '不让此条目触发后续递归', t.preventRecursion)}</details>`;
    }
    statusPanel() {
        const p = this.project, s = p.status;
        return `<div class="cw-two-columns"><div>${card('选择呈现方式', `<div class="cw-pair">${select('project.status.mode', '状态栏模式', [['none', '不使用'], ['text', '纯文字'], ['panel', '独立状态面板'], ['combined', '正文与状态一体']], s.mode)}${select('project.status.theme', '配色', [['ink', '墨金'], ['jade', '青玉'], ['rose', '烟玫瑰']], s.theme)}</div>${field('project.status.title', '状态栏标题', s.title)}${note(p.mvu.enabled ? '读取当前消息楼层的 stat_data。字段必须绑定变量；状态面板和行动按钮需要酒馆助手。' : '纯文字和独立面板使用普通酒馆正则。一体化界面需要酒馆助手，并提供可点击的行动按钮。')}`)}${card('字段与人物分组', `${s.fields.map((f, i) => `<section class="cw-field-row"><div class="cw-pair">${field(`project.status.fields.${i}.group`, '所属人物 / 分组', f.group)}${field(`project.status.fields.${i}.label`, '字段名称', f.label)}</div>${p.mvu.enabled ? select(`project.status.fields.${i}.path`, '绑定变量', [['', '请选择变量'], ...p.mvu.variables.map(v => [v.path, v.path])], f.path) : field(`project.status.fields.${i}.example`, '开场示例值', f.example)}${field(`project.status.fields.${i}.rule`, '更新条件', f.rule, { area: true, attrs: 'rows="2"' })}${btn('remove-field', '移除此字段', 'cw-quiet', `data-index="${i}"`)}</section>`).join('')}${btn('add-field', '添加字段')}`)}${card('可点击行动', `${field('project.status.actions', '每行一个行动', s.actions.join('\n'), { area: true, codec: 'lines', attrs: 'rows="4"' })}${note('在 MVU 面板或一体化界面中显示；点击只填入聊天框，不自动发送。')}`)}</div><div class="cw-preview-column">${card('实时预览', `<iframe id="cw-preview" sandbox="" title="状态栏外观预览" referrerpolicy="no-referrer"></iframe>${btn('refresh-preview', '刷新预览', 'cw-quiet')}<div class="cw-actions">${btn('export-html', '下载 HTML')}${btn('export-regex', '下载配套正则')}</div>`)}${this.statusSource()}</div></div>`;
    }
    statusSource() { try { const a = statusAssets(this.project); return card('配套输出协议', `<pre>${h(a.instruction || (this.project.mvu.enabled ? 'MVU 在消息处理完成后追加 <StatusPlaceHolderImpl/>。模型仅负责变量更新命令，状态栏读取楼层变量。' : '未启用状态栏。'))}</pre>`); } catch (e) { return card('配置提示', note(e.message)); } }
    mvuPanel() {
        const p = this.project, m = p.mvu;
        const runtime = globalThis.Mvu || globalThis.TavernHelper?.Mvu;
        return `${card('MVU 变量模式', `<div class="cw-actions">${check('project.mvu.enabled', '此卡使用 MVU', m.enabled)}${check('project.mvu.guard', '启用类型、范围与单轮幅度保护', m.guard)}</div><div class="cw-pair">${select('project.mvu.dialect', '模型更新格式', [['jsonpatch', 'JSON Patch（推荐）'], ['legacy', '旧式 _.set']], m.dialect)}${select('project.mvu.engine', '框架来源', [['existing', '复用玩家已安装的 MVU'], ['bundled', '随卡附带官方框架加载脚本']], m.engine)}</div>${note(`当前酒馆：${runtime ? '检测到 MVU 全局接口' : '未检测到运行中的 MVU（仍可制作与导出）'}。运行 MVU 卡需要酒馆助手 >= 3.4.17，并启用角色脚本。`)}${field('project.composer.request', '变量设计要求', p.composer.request, { area: true, attrs: 'rows="3" placeholder="例如：为两位主角分别设置信任、心情，并让时间和地点随剧情更新。"' })}<div class="cw-actions">${btn('generate-variables', '根据设定设计变量方案', 'cw-primary')}${btn('add-variable', '手动添加变量')}${btn('sync-fields', '按变量生成状态栏字段')}</div>`)}${this.pendingPanel()}
        <div class="cw-two-columns"><div>${m.variables.map((v, i) => { const base = `project.mvu.variables.${i}`; return card(`变量 ${i + 1} · ${v.path}`, `<div class="cw-pair">${field(`${base}.path`, '点分路径', v.path)}${select(`${base}.type`, '类型', ['string', 'number', 'boolean', 'object', 'array'], v.type)}</div>${field(`${base}.initial`, '初始值', typeof v.initial === 'string' ? v.initial : json(v.initial), { codec: 'initial', hint: v.type === 'string' ? '直接填写文字' : '填写有效 JSON 值，如 10、true、[]、{}' })}${field(`${base}.description`, '含义', v.description)}${field(`${base}.update`, '更新条件', v.update, { area: true, attrs: 'rows="3"' })}${v.type === 'number' ? `<div class="cw-triple">${['min', 'max', 'step'].map((k, n) => field(`${base}.${k}`, ['下限', '上限', '单轮最大变化'][n], v[k] ?? '', { type: 'number', codec: 'optional-number' })).join('')}</div><details><summary>阶段与行为（左闭右开区间）</summary>${field(`${base}.stages`, '阶段 JSON', json(v.stages || []), { area: true, codec: 'json', attrs: 'rows="8"', hint: '[{"min":0,"max":30,"label":"谨慎","behavior":"避免主动谈及秘密"}]' })}</details>` : ''}${btn('remove-variable', '移除此变量', 'cw-quiet', `data-index="${i}"`)}`); }).join('')}</div><div class="cw-preview-column">${card('在这里先试一轮', `${note('使用初始变量试算已声明路径的 replace / _.set 更新；不调用模型、不改聊天记录。开启保护后会应用范围和单轮上限。')}${field('simulation', '粘贴变量更新块', this.simulation, { area: true, attrs: 'rows="10" placeholder="<UpdateVariable><JSONPatch>[…]</JSONPatch></UpdateVariable>"' })}<div class="cw-actions">${btn('simulation-example', '填入示例')}${btn('simulate', '试算', 'cw-primary')}</div><pre id="cw-simulation-result">${h(this.simulationResult || '结果会显示变更前后数值与对应阶段。')}</pre>`)}${this.mvuSource()}</div></div>`;
    }
    mvuSource() { try { const a = mvuAssets(this.project.mvu); return card('将随卡导出的配置', `<details open><summary>[InitVar] 初始变量（禁用条目）</summary><pre>${h(json(a.tree))}</pre></details><details><summary>蓝灯 D1 · 当前变量与更新规则</summary><pre>${h(a.current + '\n\n' + a.rules)}</pre></details><details><summary>角色局部脚本 · ${a.scripts.length} 个</summary><pre>${h(a.scripts.map(s => s.name + '\n' + s.content).join('\n\n'))}</pre></details>${btn('export-mvu', '下载 MVU 配套包')}`); } catch (e) { return card('变量配置提示', note(e.message)); } }
    exportPanel() {
        const p = this.project, counts = contentCounts(p), issues = auditStudio(p), greetings = p.assets.filter(a => a.include && a.kind === 'greeting');
        return `<div class="cw-two-columns"><div>${card('组装角色卡', `<div class="cw-pair">${field('project.card.name', '卡名', p.card.name)}${field('project.card.creator', '作者', p.card.creator)}</div><div class="cw-pair">${field('project.card.version', '角色版本', p.card.version)}${select('project.card.format', '格式', [['v3', 'Character Card V3'], ['v2', 'Character Card V2']], p.card.format)}</div>${field('project.card.tags', '标签', p.card.tags.join('，'), { codec: 'list' })}${select('project.card.mainGreeting', '主开场（其他入选开场为备选）', greetings.map(a => [a.id, activeRevision(a).title]), p.card.mainGreeting || greetings[0]?.id)}${field('project.card.notes', '作者说明 / 玩法', p.card.notes, { area: true, attrs: 'rows="4"' })}<div class="cw-actions">${check('project.card.allowRemix', '允许二创', p.card.allowRemix)}${check('project.card.requireCredit', '需要保留署名', p.card.requireCredit)}</div><details><summary>角色专用提示词</summary>${field('project.card.systemPrompt', '系统提示', p.card.systemPrompt, { area: true })}${field('project.card.postHistory', '历史后指令', p.card.postHistory, { area: true })}</details>`)}${card('本次纳入的成果', `<div class="cw-export-list">${p.assets.map((a, i) => `<div>${check(`project.assets.${i}.include`, `${getTemplate(a.kind).label} · ${activeRevision(a).title} · v${activeRevision(a).number}`, a.include)}<small>${a.kind === 'greeting' ? '开场白' : `${a.trigger.enabled ? a.trigger.constant ? '蓝灯常驻' : '绿灯：' + a.trigger.keys.join(' / ') : '禁用'} · ${POSITIONS.find(x => x.value === a.trigger.position)?.label || ''}`}</small></div>`).join('')}</div>${note(`入选设定约 ${counts.total} 字符，常驻蓝灯约 ${counts.permanent} 字符（不是 Token 计数）。`)}`)}${card('发布介绍', `${field('project.releaseText', '可编辑的发布文案', p.releaseText, { area: true, attrs: 'rows="8"' })}${btn('generate-release', '根据成果写发布介绍')}${btn('export-release', '下载介绍', 'cw-quiet')}`)}</div><div>${card('交付前检查', `<div class="cw-audit">${issues.length ? issues.map(i => `<p data-level="${i.level}">${h(i.message)}</p>`).join('') : '<p>结构检查通过，可以导出。</p>'}</div>${btn('refresh-preview', '重新检查', 'cw-quiet')}<div class="cw-deliver">${btn('export-card', '导出正式角色卡 JSON', 'cw-primary')}${btn('export-test', '导出测试卡')}${btn('import', '作为新角色导入当前酒馆')}${btn('export-world', '单独导出世界书')}${btn('export-regex', '导出状态栏 / MVU 正则')}${btn('export-html', '导出状态栏 HTML')}</div>${note('每次导入都会新建角色和独立世界书。导入后到角色扩展中启用局部正则；MVU 卡还需启用角色脚本。')}`)}${card('工程管理', `<div class="cw-deliver">${btn('backup', '下载完整工程备份')}${btn('load-project', '载入工程备份')}${btn('load-card', '载入已有角色卡 JSON / PNG')}${btn('load-current', '载入当前聊天角色')}${btn('undo', '恢复上次操作前工程', '', this.previous ? '' : 'disabled')}${this.settings.recovery ? btn('recovery', '下载旧草稿恢复副本') : ''}${btn('new', '新建空白工程', 'cw-quiet')}</div><input type="file" id="cw-file" hidden>${note('工程备份保留讨论、待采用结果、版本和配置；已有卡的脚本与正则会保留并默认禁用，便于检查后在酒馆重新启用。')}`)}${this.rawPanel()}</div></div>`;
    }
    edit(event) {
        const el = event.target, path = el.dataset.bind;
        if (!path || this.busy) return;
        if (el.tagName === 'SELECT' || el.type === 'checkbox') return; // committed by change
        this.bind(el, false);
    }
    bind(el, refresh) {
        const path = el.dataset.bind;
        if (!path) return;
        try {
            let value = el.type === 'checkbox' ? el.checked : el.value;
            if (el.dataset.codec === 'json') value = JSON.parse(value);
            else if (el.dataset.codec === 'initial') {
                const index = Number(path.split('.')[3]), v = this.project.mvu.variables[index];
                value = v.type === 'string' ? value : JSON.parse(value);
            } else if (el.dataset.codec === 'list') value = list(value);
            else if (el.dataset.codec === 'lines') value = value.split('\n').map(s => s.trim()).filter(Boolean);
            else if (el.dataset.codec === 'boolean') value = value === 'true';
            else if (el.dataset.codec === 'nullable-number') value = value === '' ? null : Number(value);
            else if (el.dataset.codec === 'optional-number') value = value === '' ? undefined : Number(value);
            else if (el.type === 'number' || el.dataset.codec === 'number') value = Number(value);
            if (path === 'selectedRevision') { this.asset().selected = value; this.render(); this.save(); return; }
            if (path === 'simulation') this.simulation = value;
            else {
                const parts = path.split('.');
                if (parts.some(p => ['__proto__', 'constructor', 'prototype'].includes(p))) throw new Error('无效编辑路径。');
                let node = parts.shift() === 'draft' ? this.draft() : this.project;
                for (const k of parts.slice(0, -1)) { node[k] ||= {}; node = node[k]; }
                node[parts.at(-1)] = value;
            }
            el.setCustomValidity?.(''); this.save();
            if (this.tab === 'status' && !refresh) {
                clearTimeout(this.previewTimer); this.previewTimer = setTimeout(() => {
                    const frame = this.dialog.querySelector('#cw-preview');
                    if (frame) { try { frame.srcdoc = statusAssets(this.project).preview; } catch (e) { this.setNotice(e.message, true); } }
                }, 250);
            }
            if (refresh) this.render();
        } catch (e) { el.setCustomValidity?.(e.message); this.setNotice(`尚未保存该字段：${e.message}`, true); }
    }
    change(event) {
        const el = event.target;
        if (el.id === 'cw-file') { this.loadFile(el.files?.[0]); return; }
        if (!el.dataset.bind || this.busy) return;
        this.bind(el, el.tagName === 'SELECT' || el.type === 'checkbox');
    }
    async loadFile(file) {
        if (!file) return;
        try {
            const raw = this.fileMode === 'card' ? null : JSON.parse(await file.text());
            const p = this.fileMode === 'card' ? await readCardFile(file) : readStudioProject(raw);
            this.checkpoint(); this.project = p; this.drafts = raw?.editorDrafts && typeof raw.editorDrafts === 'object' ? raw.editorDrafts : {}; this.selected = p.assets[0]?.id || ''; this.save(); this.render(); this.setNotice('已载入。原工程可用“恢复上次操作前工程”找回。');
        } catch (e) { this.setNotice(e.message, true); }
    }
    async run(mode) {
        if (this.busy) return;
        try {
            await ensureHostIdle(); this.busy = true; this.cancelled = false; this.checkpoint(); this.render();
            await generateStudio({ project: this.project, mode, generate, cancelled: () => this.cancelled, changed: () => this.save(), progress: (i, count) => this.setNotice(`正在生成 ${i}/${count}，使用酒馆当前模型连接……`) });
            this.setNotice(this.cancelled ? '已停止后续生成。已完成提案与当前返回原文均已保留。' : mode === 'discuss' ? '讨论回复已保存。' : mode === 'release' ? '发布介绍已生成，可以继续编辑。' : '生成完成，请检查待采用结果。');
        } catch (e) { this.setNotice(e.message, true); }
        finally { this.busy = false; this.save(); this.render(); }
    }
    async click(event) {
        const el = event.target.closest('button'); if (!el || el.disabled) return;
        if (this.dialog.querySelector(':invalid') && (el.dataset.tab || el.dataset.kind || el.dataset.select)) { this.setNotice('请先修正标红字段，避免切换页面丢失尚未解析的内容。', true); return; }
        if (el.dataset.tab) { this.tab = el.dataset.tab; this.render(); return; }
        if (this.busy && !['cancel', 'close', 'backup'].includes(el.dataset.action)) return;
        if (el.dataset.kind) { this.project.composer.kind = el.dataset.kind; this.project.composer.target = ''; this.save(); this.render(); return; }
        if (el.dataset.select) { this.selected = el.dataset.select; this.render(); return; }
        const action = el.dataset.action, p = this.project, index = Number(el.dataset.index);
        try {
            if (this.dialog.querySelector(':invalid') && !['close', 'cancel', 'backup', 'reset-draft', 'refresh-preview'].includes(action)) throw new Error('请先修正标红的字段，再执行操作。');
            switch (action) {
                case 'close': this.dialog.close(); return;
                case 'cancel': this.cancelled = true; this.setNotice('已请求停止；当前模型请求结束后保留原文，不再发起后续请求。'); return;
                case 'generate': await this.run('create'); return;
                case 'discuss': await this.run('discuss'); return;
                case 'generate-variables': await this.run('variables'); return;
                case 'generate-release': await this.run('release'); return;
                case 'starter': p.composer.request = (STARTERS[p.composer.kind] || ['完善与已有设定的联系，给出具体的日常细节', '为这里增加一个有原因、有后果的矛盾'])[index]; break;
                case 'example': this.checkpoint(); p.brief.idea = '海边旧城，一位只在雨天营业的旧书店老板。她温和克制，似乎知道用户姐姐失踪前的行踪。故事重视日常相处、线索与慢慢建立的信任。'; p.brief.userRole = '刚搬回旧城、寻找姐姐的成年人'; p.composer.request = '请先建立完整的旧城世界观，保留足够日常空间，不急着揭开秘密。'; break;
                case 'manual': {
                    this.checkpoint(); const kind = p.composer.kind;
                    const a = addRevision(p, kind, { title: `新${getTemplate(kind).label}`, fields: Object.fromEntries(getTemplate(kind).fields.map(f => [f.key, '待补充'])) });
                    this.selected = a.id; this.tab = 'library'; break;
                }
                case 'accept': case 'accept-copy': {
                    this.checkpoint(); const proposal = p.pending.find(x => x.id === el.dataset.id);
                    if (!proposal) throw new Error('提案已不存在。');
                    if (proposal.mode === 'variables') {
                        validateVariables(proposal.value.variables);
                        p.mvu.variables = clone(proposal.value.variables); p.mvu.enabled = true; p.status.fields = clone(proposal.value.fields); p.pending = p.pending.filter(x => x.id !== proposal.id);
                        this.setNotice('变量方案已采用，已同步状态栏字段。');
                    } else {
                        if (action === 'accept-copy') { proposal.target = ''; proposal.baseRevision = ''; }
                        const a = acceptPending(p, proposal.id); this.selected = a.id; this.setNotice(`已采用「${activeRevision(a).title}」v${activeRevision(a).number}。`);
                    } break;
                }
                case 'discard': this.checkpoint(); p.pending = p.pending.filter(x => x.id !== el.dataset.id); break;
                case 'repair': {
                    const raw = p.raw; const value = parseStudioResult(raw.text, raw.meta);
                    if (['discuss', 'release'].includes(raw.meta.mode)) { p.messages.push({ id: uid(), role: 'assistant', content: value, at: Date.now() }); if (raw.meta.mode === 'release') p.releaseText = value; }
                    else p.pending.push({ ...raw.meta, id: uid(), value, createdAt: Date.now() });
                    p.raw = null; this.setNotice('已解析，可以检查并采用。'); break;
                }
                case 'save-revision': {
                    const a = this.asset(), d = this.draft(); this.checkpoint(); addRevision(p, a.kind, d, { target: a.id, instruction: '手动编辑', source: 'manual' }); this.setNotice('已保存为新版本，旧版本仍然保留。'); break;
                }
                case 'reset-draft': delete this.drafts[this.draftKey()]; break;
                case 'revise': { const a = this.asset(); p.composer.kind = a.kind; p.composer.target = a.id; p.composer.request = ''; this.tab = 'create'; break; }
                case 'remove-asset': this.checkpoint(); p.assets = p.assets.filter(a => a.id !== this.selected); this.selected = ''; break;
                case 'add-field': p.status.fields.push({ id: uid(), group: '角色', label: '新字段', path: '', example: '待更新', rule: '' }); break;
                case 'remove-field': this.checkpoint(); p.status.fields.splice(index, 1); break;
                case 'add-variable': p.mvu.variables.push({ path: `角色.变量${p.mvu.variables.length + 1}`, type: 'string', initial: '待定义', description: '', update: '', stages: [] }); break;
                case 'remove-variable': this.checkpoint(); p.mvu.variables.splice(index, 1); break;
                case 'sync-fields': this.checkpoint(); p.status.fields = p.mvu.variables.map(v => ({ id: uid(), group: v.path.split('.').slice(0, -1).join(' · ') || '状态', label: v.path.split('.').at(-1), path: v.path, example: typeof v.initial === 'string' ? v.initial : json(v.initial), rule: v.update })); break;
                case 'simulation-example': { const v = p.mvu.variables.find(v => v.type === 'number') || p.mvu.variables[0]; if (!v) throw new Error('请先添加变量。'); this.simulation = updateBlock({ [v.path]: v.type === 'number' ? Math.min(v.max ?? Infinity, v.initial + (v.step ?? 5)) : v.initial }, p.mvu); break; }
                case 'simulate': this.simulationResult = json(simulateUpdate(this.simulation, p.mvu)); break;
                case 'refresh-preview': break;
                case 'backup': download(`${p.title}-工程.json`, { ...p, editorDrafts: this.drafts }); return;
                case 'recovery': download('工坊-恢复副本.json', this.settings.recovery); return;
                case 'export-card': case 'export-test': download(`${p.card.name || p.title}${action === 'export-test' ? '-测试' : ''}.json`, compileCard(p, { test: action === 'export-test' })); this.setNotice('角色卡已导出。'); return;
                case 'export-world': download(`${p.title}-世界书.json`, compileWorld(p)); return;
                case 'export-regex': download(`${p.title}-正则.json`, [...(p.mvu.enabled ? mvuAssets(p.mvu).regex : []), ...statusAssets(p).regex]); return;
                case 'export-html': download(`${p.title}-状态栏.html`, statusAssets(p).html, 'text/html'); return;
                case 'export-mvu': { const a = mvuAssets(p.mvu); download(`${p.title}-MVU配套.json`, { definitions: p.mvu.variables, initvar: a.tree, rules: a.rules, current: a.current, scripts: a.scripts, regex: a.regex }); return; }
                case 'export-release': download(`${p.title}-发布介绍.txt`, p.releaseText, 'text/plain'); return;
                case 'import': {
                    this.busy = true; this.render(); this.setNotice('正在保存新角色与独立世界书……');
                    try { const result = await importToTavern(p); this.setNotice(`已导入「${p.card.name || p.title}」。${result.warnings.join(' ')}请在角色扩展中启用局部正则与所需脚本。`); }
                    finally { this.busy = false; this.render(); } return;
                }
                case 'load-project': case 'load-card': { const input = this.dialog.querySelector('#cw-file'); this.fileMode = action === 'load-card' ? 'card' : 'project'; input.accept = this.fileMode === 'card' ? '.json,.png' : '.json'; input.value = ''; input.click(); return; }
                case 'load-current': {
                    const ctx = context(), current = ctx.characters[ctx.characterId]; if (!current) throw new Error('请先在酒馆选中一个角色。');
                    const response = await fetch('/api/characters/get', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ avatar_url: current.avatar }) });
                    if (!response.ok) throw new Error('读取当前角色失败。'); const next = fromCharacterCard(await response.json()); this.checkpoint(); this.project = next; this.drafts = {}; this.selected = ''; break;
                }
                case 'undo': if (this.previous) { const current = clone(p); this.project = readStudioProject(this.previous); this.previous = current; this.selected = ''; this.drafts = {}; } break;
                case 'new': this.checkpoint(); this.project = newStudioProject(); this.selected = ''; this.drafts = {}; this.tab = 'create'; break;
                default: return;
            }
            this.save(); this.render();
        } catch (e) { this.setNotice(e.message, true); }
    }
}
