import { clone, asText, list, readProject as readLegacyProject } from './core.js';
import { getTemplate } from './templates.js';

export const STUDIO_VERSION = 2;
export const uid = () => globalThis.crypto.randomUUID();
export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const activeRevision = asset => asset.revisions.find(r => r.id === asset.selected) || asset.revisions.at(-1);
export const includedAssets = project => project.assets.filter(a => a.include).map(a => ({ ...a, revision: activeRevision(a) }));
export const safeJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function defaultTrigger(kind) {
    return { constant: getTemplate(kind)?.constant === true, enabled: true, keys: [], secondaryKeys: [], position: ['world', 'protagonist'].includes(kind) ? 0 : 1, depth: 4, role: 0, order: 100, probability: 100, selectiveLogic: 0, scanDepth: null, preventRecursion: true };
}

export function newStudioProject() {
    return {
        version: STUDIO_VERSION, id: uid(), title: '未命名工程', createdAt: Date.now(),
        brief: { idea: '', genre: '现代都市', style: '自然细腻', pov: '第三人称限制', userRole: '', constraints: '', knowledge: '', responseLength: 8192, contextLimit: 60000 },
        assets: [], messages: [], pending: [], raw: null, templates: {},
        composer: { kind: 'world', target: '', request: '', count: 1 },
        card: { name: '', creator: '', version: '1.0', notes: '', tags: [], mainGreeting: '', format: 'v3', systemPrompt: '', postHistory: '', allowRemix: true, requireCredit: true },
        status: { mode: 'panel', theme: 'ink', title: '此刻', actions: ['观察四周的变化', '询问对方的近况', '先做出自己的选择'], fields: [
            { id: uid(), group: '场景', label: '时间', path: '世界.时间', example: '初秋 · 傍晚', rule: '根据叙事经过的时间推进，不无故跳日。' },
            { id: uid(), group: '场景', label: '地点', path: '世界.地点', example: '旧城区', rule: '随角色实际移动改变。' },
            { id: uid(), group: '角色', label: '心情', path: '角色.心情', example: '平静', rule: '只描述角色自身情绪。' },
        ] },
        mvu: { enabled: false, dialect: 'jsonpatch', engine: 'existing', guard: true, variables: [
            { path: '世界.时间', type: 'string', initial: '初秋 · 傍晚', description: '当前故事时间', update: '按实际经过的时间推进。', stages: [] },
            { path: '世界.地点', type: 'string', initial: '旧城区', description: '当前场景', update: '发生移动时更新。', stages: [] },
            { path: '角色.心情', type: 'string', initial: '平静', description: '角色的情绪', update: '根据当轮角色自己的经历改变。', stages: [] },
            { path: '角色.信任', type: 'number', initial: 10, description: '对用户的信任', update: '守约与真诚交流增加；失约与欺骗降低；普通寒暄不反复加分。', min: 0, max: 100, step: 5,
                stages: [{ min: 0, max: 30, label: '谨慎', behavior: '保持礼貌，避免主动谈及秘密。' }, { min: 30, max: 70, label: '熟悉', behavior: '愿意分享日常，在关键事实前仍有保留。' }, { min: 70, max: 101, label: '信赖', behavior: '会主动求助和坦诚，但仍保有个人边界。' }] },
        ] },
        importedExtras: { extensions: {}, regex: [] }, releaseText: '',
    };
}

export function revisionText(revision, kind) {
    if (revision.content?.trim()) return revision.content;
    const template = getTemplate(kind);
    return Object.entries(revision.fields || {}).filter(([, value]) => asText(value).trim()).map(([key, value]) => `## ${template?.fields.find(f => f.key === key)?.label || key}\n${value}`).join('\n\n');
}

export function normalizeProposal(value, kind) {
    const template = getTemplate(kind);
    if (!template || !isRecord(value)) throw new Error('生成结果的模块或结构无效。');
    if (!asText(value.title).trim()) throw new Error('生成结果缺少名称。');
    const fields = {};
    for (const f of template.fields) if (typeof value.fields?.[f.key] === 'string') fields[f.key] = value.fields[f.key];
    const content = asText(value.content);
    if (!content.trim() && template.fields.some(f => !asText(fields[f.key]).trim())) throw new Error(`「${value.title}」缺少模板字段，请在原始结果中补齐或重新生成。`);
    if ((content.length + Object.values(fields).join('').length) > 160000) throw new Error('单个成果超过 16 万字符，请拆分。');
    return { title: value.title.trim(), fields, content, aliases: [...new Set(list(value.aliases))], summary: asText(value.summary), greetingOverrides: isRecord(value.greetingOverrides) ? clone(value.greetingOverrides) : {} };
}

export function addRevision(project, kind, value, { target = '', instruction = '', source = 'manual', expectedRevision } = {}) {
    const normalized = normalizeProposal(value, kind);
    const asset = target ? project.assets.find(a => a.id === target) : null;
    if (target && !asset) throw new Error('目标成果已不存在，无法写入。');
    if (asset && asset.kind !== kind) throw new Error('修改的模块类型不匹配。');
    if (asset && expectedRevision && asset.selected !== expectedRevision) throw new Error('这个成果已切换或更新版本。请先比较当前版本，避免覆盖更新后的内容。');
    const revision = { ...normalized, id: uid(), number: asset ? Math.max(...asset.revisions.map(r => r.number)) + 1 : 1, createdAt: Date.now(), instruction, source };
    if (asset) { asset.revisions.push(revision); asset.selected = revision.id; }
    else {
        const created = { id: uid(), kind, include: true, context: true, selected: revision.id, revisions: [revision], trigger: { ...defaultTrigger(kind), keys: normalized.aliases.length ? normalized.aliases : [normalized.title] } };
        project.assets.push(created);
        if (kind === 'greeting' && !project.card.mainGreeting) project.card.mainGreeting = created.id;
        return created;
    }
    return asset;
}

export function acceptPending(project, pendingId) {
    const index = project.pending.findIndex(p => p.id === pendingId);
    if (index < 0) throw new Error('待采用的结果已不存在。');
    const proposal = project.pending[index];
    const result = addRevision(project, proposal.kind, proposal.value, { target: proposal.target, expectedRevision: proposal.baseRevision, instruction: proposal.instruction, source: 'ai' });
    project.pending.splice(index, 1);
    return result;
}

export function migrateLegacy(raw) {
    const legacy = readLegacyProject(raw);
    const p = newStudioProject();
    p.title = legacy.character.name || '旧版工程';
    p.brief = { ...p.brief, ...legacy.brief, style: legacy.brief.tone || p.brief.style };
    p.card = { ...p.card, name: legacy.character.name, creator: legacy.character.creator, notes: legacy.character.creator_notes, version: legacy.character.character_version, tags: legacy.character.tags, systemPrompt: legacy.character.system_prompt, postHistory: legacy.character.post_history_instructions };
    if (legacy.character.description.trim()) addRevision(p, 'protagonist', { title: legacy.character.name || '主角', content: [legacy.character.description, legacy.character.personality, legacy.character.mes_example].filter(Boolean).join('\n\n') }, { source: 'migration' });
    const map = { background: 'world', rules: 'rule_simple', character: 'protagonist', plot: 'event', custom: 'culture' };
    for (const entry of legacy.entries) {
        const kind = map[entry.category] || entry.category;
        const a = addRevision(p, getTemplate(kind) ? kind : 'location', { title: entry.title || '旧条目', content: entry.content || '待补充', aliases: entry.keys }, { source: 'migration' });
        a.trigger = { ...a.trigger, ...entry }; delete a.trigger.content; delete a.trigger.title;
    }
    for (const [i, opening] of [legacy.character.first_mes, ...legacy.character.alternate_greetings].entries()) {
        if (opening.trim()) addRevision(p, 'greeting', { title: `开场 ${i + 1}`, fields: { scenario: legacy.character.scenario || '按原卡设定', opening } }, { source: 'migration' });
    }
    p.status = { ...p.status, mode: legacy.status.enabled ? 'panel' : 'none', title: legacy.status.title, theme: legacy.status.theme, fields: legacy.status.fields.map(f => ({ ...f, id: uid(), group: '状态', path: '' })) };
    return p;
}

export function readStudioProject(input) {
    const raw = typeof input === 'string' ? JSON.parse(input) : clone(input);
    if (raw?.version === 1) return migrateLegacy(raw);
    if (!isRecord(raw) || raw.version !== 2 || !Array.isArray(raw.assets) || !Array.isArray(raw.messages)) throw new Error('请选择工坊工程备份；角色卡请使用「载入角色卡」。');
    if (raw.assets.length > 500 || JSON.stringify(raw).length > 12_000_000) throw new Error('工程过大，请拆分后导入。');
    const p = newStudioProject();
    const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
    for (const key of ['id', 'title', 'createdAt', 'releaseText']) if (raw[key] !== undefined) p[key] = raw[key];
    for (const key of ['brief', 'card', 'composer', 'status', 'mvu', 'importedExtras']) if (isRecord(raw[key])) p[key] = { ...p[key], ...raw[key] };
    const ids = new Set();
    p.assets = raw.assets.map(a => {
        if (!isRecord(a) || !getTemplate(a.kind) || !Array.isArray(a.revisions) || !a.revisions.length || !validId(a.id) || ids.has(a.id)) throw new Error('工程成果结构无效或 ID 重复。');
        ids.add(a.id);
        const revisionIds = new Set();
        for (const r of a.revisions) {
            if (!isRecord(r) || !validId(r.id) || revisionIds.has(r.id)) throw new Error('成果版本 ID 无效或重复。');
            revisionIds.add(r.id);
            if (!isRecord(r) || typeof r.title !== 'string' || !isRecord(r.fields || {}) || !Number.isInteger(r.number) || r.number < 1) throw new Error('成果版本结构无效。');
            if (r.content !== undefined && typeof r.content !== 'string' || Object.values(r.fields || {}).some(v => typeof v !== 'string') || r.aliases !== undefined && (!Array.isArray(r.aliases) || r.aliases.some(v => typeof v !== 'string'))) throw new Error('成果正文或别名格式无效。');
        }
        if (!a.revisions.some(r => r.id === a.selected)) throw new Error('成果选择了不存在的版本。');
        if (a.trigger && (!Array.isArray(a.trigger.keys) || !Array.isArray(a.trigger.secondaryKeys))) throw new Error('世界书关键词格式无效。');
        return { ...a, include: a.include !== false, context: a.context !== false, trigger: { ...defaultTrigger(a.kind), ...a.trigger } };
    });
    p.messages = raw.messages.filter(m => isRecord(m) && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string');
    p.pending = Array.isArray(raw.pending) ? raw.pending.filter(p => isRecord(p) && validId(p.id) && (getTemplate(p.kind) || p.mode === 'variables') && isRecord(p.value)) : [];
    p.raw = isRecord(raw.raw) ? raw.raw : null;
    p.templates = isRecord(raw.templates) ? Object.fromEntries(Object.entries(raw.templates).filter(([k, v]) => getTemplate(k) && typeof v === 'string')) : {};
    if (!Array.isArray(p.status.fields) || !Array.isArray(p.status.actions) || !Array.isArray(p.mvu.variables)) throw new Error('状态栏或 MVU 配置无效。');
    for (const key of ['title', 'releaseText']) if (typeof p[key] !== 'string') throw new Error('工程名称或发布文案格式无效。');
    for (const key of ['idea', 'genre', 'style', 'pov', 'userRole', 'constraints', 'knowledge']) if (typeof p.brief[key] !== 'string') throw new Error('创作底稿格式无效。');
    for (const key of ['name', 'creator', 'version', 'notes', 'mainGreeting', 'format', 'systemPrompt', 'postHistory']) if (typeof p.card[key] !== 'string') throw new Error('角色卡信息格式无效。');
    if (!Array.isArray(p.card.tags) || p.card.tags.some(v => typeof v !== 'string') || p.status.fields.some(f => !isRecord(f) || typeof f.label !== 'string') || p.status.actions.some(v => typeof v !== 'string') || p.mvu.variables.some(v => !isRecord(v) || typeof v.path !== 'string')) throw new Error('标签、状态栏或变量格式无效。');
    for (const pending of p.pending) {
        if (pending.mode === 'variables') { if (!Array.isArray(pending.value.variables) || !Array.isArray(pending.value.fields)) throw new Error('变量提案结构无效。'); }
        else pending.value = normalizeProposal(pending.value, pending.kind);
    }
    return p;
}

export function draftFromAsset(asset) { return clone(activeRevision(asset)); }
export function contentCounts(project) {
    let total = 0, permanent = 0;
    for (const a of includedAssets(project)) {
        if (a.kind === 'greeting' || !a.trigger.enabled) continue;
        const count = revisionText(a.revision, a.kind).length; total += count;
        if (a.trigger.constant) permanent += count;
    }
    return { total, permanent };
}
