export const VERSION = 1;
export const CATEGORIES = [
    ['background', '故事背景', '时代、社会环境、故事起点', true],
    ['rules', '世界观与规则', '力量体系、科技边界、世界运行规则', true],
    ['npc', 'NPC 人设', '身份、性格、动机、说话方式与剧情用途'],
    ['character', '补充人设', '主角经历、习惯、秘密与不同侧面'],
    ['location', '地点', '城市、街区、建筑、室内空间'],
    ['school', '学校', '校风、院系、课程、学生组织与校园传闻'],
    ['family', '家族', '成员、家规、产业、利益与内部矛盾'],
    ['organization', '组织与势力', '公司、宗门、帮派、协会及势力关系'],
    ['relationship', '人物关系', '共同经历、关系边界、误解与转变条件'],
    ['event', '历史与事件', '时间线、重大事件、正在酝酿的冲突'],
    ['item', '物品与能力', '关键道具、资源、技能及使用限制'],
    ['custom', '文化与日常', '节日、礼仪、饮食、经济与生活习惯'],
    ['plot', '剧情钩子', '支线、悬念、可供用户选择的事件入口'],
    ['secret', '秘密与伏笔', '知情范围、揭露条件、避免提前泄底'],
].map(([id, label, hint, constant = false]) => ({ id, label, hint, constant }));

export const POSITIONS = [
    [0, '角色定义之前 ↑Char'], [1, '角色定义之后 ↓Char'],
    [2, '作者注释之前 ↑AN'], [3, '作者注释之后 ↓AN'],
    [4, '聊天指定深度 @D'], [5, '示例消息之前 ↑EM'], [6, '示例消息之后 ↓EM'],
].map(([value, label]) => ({ value, label }));

export const CHARACTER_FIELDS = [
    ['name', '角色姓名'], ['description', '完整人设', '身份、外貌、经历、动机、矛盾、习惯、边界'],
    ['personality', '性格摘要'], ['scenario', '故事场景与用户身份'],
    ['first_mes', '首条开场白'], ['mes_example', '示例对话', '使用 <START>、{{user}}:、{{char}}:'],
    ['alternate_greetings', '备选开场白', '不同开场之间单独一行写 ---'],
    ['creator_notes', '作者说明'], ['system_prompt', '角色专用系统提示'],
    ['post_history_instructions', '历史后指令'], ['tags', '标签', '用中文或英文逗号分隔'],
    ['creator', '作者'], ['character_version', '角色版本'],
];

export const clone = (value) => structuredClone(value);
export const asText = (value, fallback = '') => typeof value === 'string' ? value : fallback;
export const list = (value) => Array.isArray(value) ? value.map(x => asText(x).trim()).filter(Boolean) : asText(value).split(/[,，\n]/).map(x => x.trim()).filter(Boolean);
const integer = (value, fallback, min, max) => Number.isFinite(Number(value)) && value !== null && value !== '' ? Math.min(max, Math.max(min, Math.round(Number(value)))) : fallback;
const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
export const categoryLabel = (id) => CATEGORIES.find(x => x.id === id)?.label || '补充设定';

export function emptyCharacter() {
    return Object.fromEntries(CHARACTER_FIELDS.map(([key]) => [key, ['alternate_greetings', 'tags'].includes(key) ? [] : key === 'character_version' ? '1.0' : '']));
}

export function defaultStatus() {
    return {
        enabled: true, title: '此刻', theme: 'ink',
        fields: [
            { label: '时间', example: '周一 · 傍晚', rule: '随剧情推进，保持时间连续。' },
            { label: '地点', example: '旧城区的书店', rule: '使用当前实际场景。' },
            { label: '心情', example: '平静中带着好奇', rule: '只描述角色自己的情绪。' },
            { label: '关系', example: '初次见面', rule: '根据已经发生的互动渐进变化。' },
        ],
    };
}

export function newProject() {
    return {
        version: VERSION,
        brief: { idea: '', genre: '现代都市', tone: '细腻、自然，有人物张力', userRole: '', constraints: '', revision: '', categories: ['background', 'rules', 'npc', 'location', 'relationship', 'plot'], count: 12, responseLength: 4096 },
        character: emptyCharacter(), entries: [], status: defaultStatus(),
    };
}

export function normalizeCharacter(value) {
    if (!record(value)) throw new Error('人设结果必须是 JSON 对象。');
    const result = emptyCharacter();
    for (const [key] of CHARACTER_FIELDS) result[key] = ['tags', 'alternate_greetings'].includes(key) ? list(value[key]) : asText(value[key], result[key]);
    if (!result.name.trim() || !result.description.trim() || !result.first_mes.trim()) throw new Error('人设缺少姓名、完整人设或开场白，请补齐后重试。');
    return result;
}

export function normalizeEntry(value, id = 0, forcedCategory) {
    if (!record(value)) throw new Error('世界书条目必须是 JSON 对象。');
    const category = CATEGORIES.find(x => x.id === (forcedCategory || value.category)) || CATEGORIES[3];
    const keys = [...new Set(list(value.keys))];
    const title = asText(value.title).trim();
    const content = asText(value.content).trim();
    if (!title || !content) throw new Error('世界书条目缺少标题或正文。');
    const constant = typeof value.constant === 'boolean' ? value.constant : category.constant;
    if (!constant && !keys.length) throw new Error(`「${title}」是绿灯条目，至少需要一个关键词。`);
    return {
        id, category: category.id, title, content, keys,
        secondaryKeys: list(value.secondaryKeys), constant,
        enabled: value.enabled !== false,
        position: integer(value.position, category.constant ? 0 : 1, 0, 6),
        depth: integer(value.depth, 4, 0, 100), order: integer(value.order, 100, 0, 10000),
        role: integer(value.role, 0, 0, 2), probability: integer(value.probability, 100, 0, 100),
        selectiveLogic: integer(value.selectiveLogic, 0, 0, 3),
    };
}

function safeValue(value) {
    return asText(value).replace(/[<>\r\n]/g, ' ').trim();
}

export function normalizeStatus(value) {
    if (!record(value) || !Array.isArray(value.fields) || !value.fields.length || value.fields.length > 8) throw new Error('状态栏需要 1～8 个字段。');
    const fields = value.fields.map(field => {
        if (!record(field) || !asText(field.label).trim()) throw new Error('状态栏字段需要名称。');
        return { label: safeValue(field.label), example: safeValue(field.example) || '待更新', rule: asText(field.rule) };
    });
    return { enabled: value.enabled !== false, title: safeValue(value.title) || '此刻', theme: ['ink', 'jade', 'rose'].includes(value.theme) ? value.theme : 'ink', fields };
}

/** Accept plain JSON, fenced JSON, or a JSON object surrounded by model commentary; never eval. */
export function parseModelJson(raw) {
    if (record(raw)) return raw;
    if (typeof raw !== 'string' || raw.length > 2_000_000) throw new Error('模型没有返回有效文本，或结果超过 2 MB。');
    const text = raw.replace(/^\uFEFF/, '').trim();
    const candidates = [text];
    for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) candidates.push(match[1]);
    // Balanced braces, respecting escaped quotes. Do not greedily swallow trailing prose.
    let start = -1, depth = 0, quoted = false, escaped = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (start < 0) { if (c === '{') { start = i; depth = 1; } continue; }
        if (quoted) {
            if (escaped) escaped = false;
            else if (c === '\\') escaped = true;
            else if (c === '"') quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) { candidates.push(text.slice(start, i + 1)); start = -1; }
    }
    for (const candidate of candidates) {
        try { const data = JSON.parse(candidate); if (record(data)) return data; } catch { /* Try the next bounded candidate. */ }
    }
    throw new Error('模型输出不是完整 JSON，可能被截断。可以提高输出长度，或在「交付」中修正原始结果后应用。');
}

export const escapeHtml = (value) => asText(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function buildStatusAssets(value) {
    const status = normalizeStatus(value);
    const colors = { ink: ['#151d2b', '#d8bd87', '#f1eee7'], jade: ['#122b29', '#a2d5bd', '#edf7f1'], rose: ['#30222c', '#e0afbf', '#fff0f5'] }[status.theme];
    // Fixed tag names keep arbitrary model text out of the regular expression.
    const pattern = '<cw_status>\\s*' + status.fields.map((_, i) => `<s${i + 1}>([^<>\\r\\n]*)<\\/s${i + 1}>\\s*`).join('') + '<\\/cw_status>';
    // Encode dollars in static labels: ST interprets $1 even inside replacement HTML text.
    const label = (text) => escapeHtml(text).replace(/\$/g, '&#36;').replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
    const cells = status.fields.map((f, i) => `<div style="padding:9px 0;border-top:1px solid ${colors[1]}44"><span style="color:${colors[1]};font-size:12px">${label(f.label)}</span><br><span style="color:${colors[2]}">$${i + 1}</span></div>`).join('');
    const html = `<div class="cw-status-card" style="background:${colors[0]};color:${colors[2]};border:1px solid ${colors[1]}66;border-radius:14px;padding:16px 20px;margin:12px 0;line-height:1.6"><div style="color:${colors[1]};font-weight:600;margin-bottom:6px">${label(status.title)}</div>${cells}</div>`;
    const sample = '<cw_status>\n' + status.fields.map((f, i) => `<s${i + 1}>${f.example}</s${i + 1}>`).join('\n') + '\n</cw_status>';
    const instruction = `每次角色回复末尾追加且只追加一个状态块，放在正文后，不放进代码围栏。字段顺序和标签必须完全一致；值用单行纯文本，不包含尖括号或 HTML，不代替 {{user}} 决定行动、内心或同意。初始示例如下，后续应按实际剧情更新而非反复复制：\n${sample}\n字段说明：\n${status.fields.map((f, i) => `s${i + 1} = ${f.label}：${f.rule || '根据当前剧情更新，不凭空跳变。'}`).join('\n')}`;
    const regex = { id: 'card-workshop-status-v1', scriptName: `角色卡工坊 · ${status.title}`, findRegex: `/${pattern}/g`, replaceString: html, trimStrings: [], placement: [2], disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null };
    const preview = sample.replace(new RegExp(pattern, 'g'), (...args) => html.replace(/\$(\d+)/g, (_, n) => escapeHtml(args[Number(n)])));
    return { regex, html, sample, instruction, preview };
}

export function allEntries(project) {
    const entries = project.entries.map((e, i) => normalizeEntry(e, i));
    if (project.status.enabled) entries.push(normalizeEntry({ category: 'rules', title: '状态栏输出协议', content: buildStatusAssets(project.status).instruction, constant: true, position: 4, depth: 0, order: 1000, keys: [] }, entries.length));
    return entries;
}

export function toWorldInfo(project) {
    return { name: `${project.character.name || '未命名角色'} · 世界书`, entries: Object.fromEntries(allEntries(project).map(e => [e.id, {
        uid: e.id, key: e.keys, keysecondary: e.secondaryKeys, comment: `[${categoryLabel(e.category)}] ${e.title}`,
        content: e.content, constant: e.constant, vectorized: false, selective: e.secondaryKeys.length > 0,
        selectiveLogic: e.selectiveLogic, order: e.order, position: e.position, depth: e.depth, role: e.role,
        disable: !e.enabled, addMemo: true, displayIndex: e.id,
        probability: e.probability, useProbability: true, excludeRecursion: false, preventRecursion: true, delayUntilRecursion: false,
        scanDepth: null, caseSensitive: false, matchWholeWords: false, group: '', groupOverride: false, groupWeight: 100,
        sticky: 0, cooldown: 0, delay: 0, automationId: '', outletName: '', ignoreBudget: false,
        extensions: { card_workshop_category: e.category },
    }])) };
}

export function toCharacterBook(project) {
    const world = toWorldInfo(project);
    return { name: world.name, description: '角色卡工坊生成的配套世界书', scan_depth: 2, token_budget: 2048, recursive_scanning: false, extensions: {}, entries: Object.values(world.entries).map(e => ({
        id: e.uid, keys: e.key, secondary_keys: e.keysecondary, comment: e.comment, content: e.content,
        enabled: !e.disable, constant: e.constant, selective: e.selective, insertion_order: e.order,
        case_sensitive: false, use_regex: false, position: e.position === 0 ? 'before_char' : 'after_char',
        extensions: { position: e.position, depth: e.depth, role: e.role, probability: e.probability, useProbability: true,
            selectiveLogic: e.selectiveLogic, display_index: e.displayIndex, prevent_recursion: true,
            exclude_recursion: false, match_whole_words: false, case_sensitive: false, vectorized: false,
            card_workshop_category: e.extensions.card_workshop_category },
    })) };
}

export function toCard(project) {
    const character = normalizeCharacter(project.character);
    return { spec: 'chara_card_v2', spec_version: '2.0', data: { ...character,
        character_book: toCharacterBook(project),
        extensions: { talkativeness: '0.5', fav: false, world: '',
            regex_scripts: project.status.enabled ? [buildStatusAssets(project.status).regex] : [],
            card_workshop: { version: VERSION },
        },
    } };
}

export function readProject(raw) {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!record(data) || data.version !== VERSION || !record(data.brief) || !record(data.character) || !Array.isArray(data.entries)) throw new Error('这不是支持的工坊工程文件。请导入「工程备份」，而不是角色卡 JSON。');
    if (data.entries.length > 200) throw new Error('工程最多支持 200 条世界书条目。');
    const base = newProject();
    for (const key of ['idea', 'genre', 'tone', 'userRole', 'constraints', 'revision']) base.brief[key] = asText(data.brief[key], base.brief[key]);
    base.brief.categories = list(data.brief.categories).filter(x => CATEGORIES.some(c => c.id === x));
    base.brief.count = integer(data.brief.count, 12, 1, 40);
    base.brief.responseLength = integer(data.brief.responseLength, 4096, 1024, 16384);
    for (const [key] of CHARACTER_FIELDS) base.character[key] = ['tags', 'alternate_greetings'].includes(key) ? list(data.character[key]) : asText(data.character[key], base.character[key]);
    // In-progress edits may be incomplete; strict entry checks happen at export/generation time.
    base.entries = data.entries.map((e, i) => ({ ...normalizeEntry({ ...e, title: asText(e.title) || '未命名条目', content: asText(e.content) || '待补充', constant: true }, i), title: asText(e.title), content: asText(e.content), constant: e.constant === true }));
    if (!record(data.status) || !Array.isArray(data.status.fields) || !data.status.fields.length || data.status.fields.length > 8) throw new Error('工程的状态栏结构无效。');
    base.status = { enabled: data.status.enabled !== false, title: asText(data.status.title), theme: ['ink', 'jade', 'rose'].includes(data.status.theme) ? data.status.theme : 'ink', fields: data.status.fields.map(f => ({ label: asText(f?.label), example: asText(f?.example), rule: asText(f?.rule) })) };
    return base;
}

export function auditProject(project) {
    const issues = [];
    try { toCard(project); } catch (error) { issues.push({ level: 'error', message: error.message }); }
    const blue = project.entries.filter(e => e.enabled && e.constant);
    if (blue.length > 3) issues.push({ level: 'warning', message: `有 ${blue.length} 条常驻蓝灯。建议仅保留基础规则，具体人物和地点用绿灯，节省上下文。` });
    const titles = new Set();
    for (const e of project.entries) {
        if (titles.has(e.title)) issues.push({ level: 'warning', message: `「${e.title}」标题重复，请检查是否为重复设定。` });
        titles.add(e.title);
        if (e.enabled && !e.constant && !e.keys.length) issues.push({ level: 'error', message: `「${e.title}」缺少触发关键词。` });
        if (e.category === 'secret' && e.constant) issues.push({ level: 'warning', message: `「${e.title}」秘密设为常驻，可能导致提前剧透。` });
        if (e.keys.some(key => key.length === 1 || ['我', '你', '他', '她', '学校', '家族'].includes(key))) issues.push({ level: 'warning', message: `「${e.title}」有宽泛关键词，建议改成专有名词。` });
    }
    if (!project.character.mes_example) issues.push({ level: 'warning', message: '还没有示例对话，角色语气可能不够稳定。' });
    if (project.status.enabled) issues.push({ level: 'info', message: '导入后需允许此角色的局部正则；状态栏由模型按协议更新，不是 MVU 数值引擎。' });
    return issues;
}
