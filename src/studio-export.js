import { includedAssets, activeRevision, revisionText, newStudioProject, addRevision, isRecord } from './studio-model.js';
import { getTemplate, STYLES } from './templates.js';
import { mvuAssets, updateBlock } from './mvu.js';
import { statusAssets } from './status.js';

export function worldEntry(title, content, trigger = {}, category = 'rule_simple') {
    const t = { constant: true, enabled: true, keys: [], secondaryKeys: [], position: 4, depth: 1, role: 0, order: 100, probability: 100, selectiveLogic: 0, scanDepth: null, preventRecursion: true, ...trigger };
    for (const [key, min, max] of [['position', 0, 6], ['depth', 0, 100], ['role', 0, 2], ['order', 0, 100000], ['probability', 0, 100], ['selectiveLogic', 0, 3]]) if (!Number.isInteger(t[key]) || t[key] < min || t[key] > max) throw new Error(`「${title}」的 ${key} 配置无效。`);
    if (!Array.isArray(t.keys) || !Array.isArray(t.secondaryKeys) || [...t.keys, ...t.secondaryKeys].some(k => typeof k !== 'string')) throw new Error(`「${title}」关键词必须是文本列表。`);
    if (t.scanDepth !== null && (!Number.isInteger(t.scanDepth) || t.scanDepth < 0 || t.scanDepth > 1000)) throw new Error(`「${title}」扫描深度无效。`);
    if (t.enabled && !t.constant && !t.keys.some(k => k.trim())) throw new Error(`「${title}」是绿灯条目，需要至少一个关键词。`);
    if (!content.trim()) throw new Error(`「${title}」正文为空。`);
    return { uid: 0, key: t.keys, keysecondary: t.secondaryKeys, comment: title, content, constant: t.constant, vectorized: false, selective: t.secondaryKeys.length > 0, selectiveLogic: t.selectiveLogic, order: t.order, position: t.position, depth: t.depth, role: t.role, disable: !t.enabled, addMemo: true, displayIndex: 0, probability: t.probability, useProbability: true, excludeRecursion: false, preventRecursion: t.preventRecursion, delayUntilRecursion: false, scanDepth: t.scanDepth, caseSensitive: false, matchWholeWords: false, group: '', groupOverride: false, groupWeight: 100, sticky: 0, cooldown: 0, delay: 0, automationId: '', outletName: '', ignoreBudget: false, extensions: { card_workshop_category: category } };
}
export function compileWorld(p) {
    const entries = includedAssets(p).filter(a => a.kind !== 'greeting').map(a => worldEntry(`[${getTemplate(a.kind).label}] ${a.revision.title}`, revisionText(a.revision, a.kind), a.trigger, a.kind));
    entries.push(worldEntry('写作方式与用户边界', `叙事视角：${p.brief.pov}。文风：${p.brief.style}。${STYLES.find(s => s[0] === p.brief.style)?.[1] || ''}不要替 {{user}} 发言、决定行动或内心。${p.brief.constraints ? '\n作者要求：' + p.brief.constraints : ''}`, { position: 0, order: 10 }, 'style'));
    const status = statusAssets(p);
    if (status.instruction) entries.push(worldEntry('状态栏输出协议', status.instruction, { depth: 0, order: 1000 }));
    if (p.mvu.enabled) {
        const mvu = mvuAssets(p.mvu);
        entries.push(worldEntry('[InitVar] 初始变量', JSON.stringify(mvu.tree, null, 2), { enabled: false, position: 0, order: 0 }));
        entries.push(worldEntry('MVU 当前变量', mvu.current, { order: 900 }));
        entries.push(worldEntry('MVU 更新规则与输出格式', mvu.rules, { order: 1000 }));
    }
    return { name: `${p.card.name || p.title} · 世界书`, entries: Object.fromEntries(entries.map((e, i) => [i, { ...e, uid: i, displayIndex: i }])) };
}
export function characterBook(world) {
    return { name: world.name, description: '角色卡工坊：所选成果与配套规则', scan_depth: 2, token_budget: 8192, recursive_scanning: false, extensions: {}, entries: Object.values(world.entries).map(e => ({ id: e.uid, keys: e.key, secondary_keys: e.keysecondary, comment: e.comment, content: e.content, enabled: !e.disable, constant: e.constant, selective: e.selective, insertion_order: e.order, case_sensitive: e.caseSensitive, use_regex: false, position: e.position === 0 ? 'before_char' : 'after_char', extensions: { position: e.position, depth: e.depth, role: e.role, probability: e.probability, useProbability: true, selectiveLogic: e.selectiveLogic, display_index: e.displayIndex, prevent_recursion: e.preventRecursion, exclude_recursion: e.excludeRecursion, match_whole_words: false, case_sensitive: false, vectorized: false, scan_depth: e.scanDepth, card_workshop_category: e.extensions.card_workshop_category } })) };
}
export function compileCard(p, { test = false } = {}) {
    const assets = includedAssets(p);
    const protagonists = assets.filter(a => a.kind === 'protagonist');
    const greetings = assets.filter(a => a.kind === 'greeting');
    const main = greetings.find(a => a.id === p.card.mainGreeting) || greetings[0];
    const name = p.card.name.trim() || protagonists[0]?.revision.title || '';
    if (!name) throw new Error('请填写角色卡名称或采用一份主角人设。');
    if (!assets.some(a => a.kind !== 'greeting')) throw new Error('请至少选择一份设定成果组卡。');
    if (!main) throw new Error('请至少生成或手写一个开场白，并勾选组卡。');
    const status = statusAssets(p), mvu = p.mvu.enabled ? mvuAssets(p.mvu) : null;
    const opening = a => {
        let text = a.revision.fields?.opening || a.revision.content || '';
        if (!text.trim()) throw new Error(`开场白「${a.revision.title}」为空。`);
        if (mvu) {
            text += '\n' + updateBlock(a.revision.greetingOverrides, p.mvu);
            if (p.status.mode !== 'none' && !/<StatusPlaceHolderImpl\s*\/>/.test(text)) text += '\n<StatusPlaceHolderImpl/>';
        } else if (status.sample && !text.includes('<cw_status>')) text += '\n' + status.sample;
        return text.trim();
    };
    const world = compileWorld(p);
    const extra = structuredClone(p.importedExtras?.extensions || {});
    const importedScripts = extra.tavern_helper?.scripts || [];
    const scripts = [...importedScripts, ...(mvu?.scripts || [])];
    const regex = [...(p.importedExtras?.regex || []), ...(mvu?.regex || []), ...status.regex];
    if (mvu && p.status.mode === 'none') regex.push({ ...mvu.regex[1], id: mvu.regex[1].id + '-display', scriptName: '工坊 · 隐藏状态占位符', markdownOnly: true, promptOnly: false });
    const summary = protagonists.map(a => `${a.revision.title}：${a.revision.summary || a.revision.fields?.identity || '具体设定见世界书。'}`).join('\n');
    const data = { name: test ? `${name} · 测试` : name, description: summary || p.brief.idea || '根据配套世界书中的设定扮演。', personality: protagonists.map(a => a.revision.summary).filter(Boolean).join('\n'), scenario: main.revision.fields?.scenario || '', first_mes: opening(main), mes_example: '', alternate_greetings: greetings.filter(a => a.id !== main.id).map(opening), creator_notes: [p.card.notes, `二创：${p.card.allowRemix ? '允许' : '请联系作者'}；署名：${p.card.requireCredit ? '需要保留作者署名' : '按作者说明'}。`, mvu ? '使用 MVU 变量框架与酒馆助手 >= 3.4.17；导入后启用角色局部正则及脚本。' : status.needsHelper ? '一体化状态界面需要酒馆助手，导入后启用局部正则。' : '状态栏使用角色局部正则，导入后请启用。', test ? '测试版本：用于验证开场、触发及变量更新。' : ''].filter(Boolean).join('\n'), system_prompt: p.card.systemPrompt, post_history_instructions: p.card.postHistory, tags: p.card.tags, creator: p.card.creator, character_version: p.card.version, character_book: characterBook(world), extensions: { ...extra, talkativeness: '0.5', fav: false, world: '', regex_scripts: regex, ...(scripts.length ? { tavern_helper: { ...extra.tavern_helper, scripts } } : {}), card_workshop: { version: 2, mvu: p.mvu.enabled, exportedAt: Date.now() } } };
    if (p.card.format === 'v2') return { spec: 'chara_card_v2', spec_version: '2.0', data };
    return { spec: 'chara_card_v3', spec_version: '3.0', data: { ...data, assets: [], nickname: '', creator_notes_multilingual: {}, source: [], group_only_greetings: [], creation_date: Math.floor(p.createdAt / 1000), modification_date: Math.floor(Date.now() / 1000) } };
}
export function auditStudio(p) {
    const issues = [];
    try { compileCard(p); } catch (e) { issues.push({ level: 'error', message: e.message }); }
    if (p.pending.length) issues.push({ level: 'warning', message: `还有 ${p.pending.length} 份待采用结果，它们不会进入角色卡。` });
    const blue = includedAssets(p).filter(a => a.trigger.constant && a.trigger.enabled);
    const count = blue.reduce((sum, a) => sum + revisionText(a.revision, a.kind).length, 0);
    if (count > 10000) issues.push({ level: 'warning', message: `蓝灯常驻设定约 ${count} 字符。请核对模型上下文和世界书预算，具体人物地点可改为绿灯。` });
    if (p.mvu.enabled) issues.push({ level: 'info', message: p.mvu.engine === 'existing' ? '复用已安装的 MVU；导入后需启用角色保护脚本、局部正则与酒馆助手渲染。' : '附带固定版本 MVU 加载脚本，需要访问 CDN；不要与全局 MVU 重复启用。' });
    if (p.mvu.enabled && !p.mvu.guard) issues.push({ level: 'warning', message: '变量保护已关闭：数值范围和单轮上限仅由模型提示词约束。' });
    if (p.mvu.enabled && includedAssets(p).some(a => a.kind === 'greeting' && Object.keys(a.revision.greetingOverrides || {}).length)) issues.push({ level: 'info', message: '开场差异通过 MVU 更新块生效；开启单轮保护时，数值覆盖同样受变化上限约束。请在酒馆新聊天验证。' });
    return issues;
}
export function fromCharacterCard(card) {
    const data = card?.data || card;
    if (!isRecord(data) || typeof data.name !== 'string' || typeof data.description !== 'string') throw new Error('不是可识别的角色卡 JSON。');
    const p = newStudioProject();
    p.title = data.name; p.card = { ...p.card, name: data.name, creator: data.creator || '', notes: data.creator_notes || '', version: data.character_version || '1.0', tags: Array.isArray(data.tags) ? data.tags : [], format: card.spec === 'chara_card_v2' ? 'v2' : 'v3', systemPrompt: data.system_prompt || '', postHistory: data.post_history_instructions || '' };
    p.status.mode = 'none';
    if (data.description.trim()) addRevision(p, 'protagonist', { title: data.name, content: [data.description, data.personality, data.mes_example].filter(Boolean).join('\n\n') }, { source: 'import' });
    for (const [i, text] of [data.first_mes, ...(data.alternate_greetings || [])].entries()) if (typeof text === 'string' && text.trim()) addRevision(p, 'greeting', { title: `原卡开场 ${i + 1}`, fields: { scenario: data.scenario || '原卡场景', opening: text } }, { source: 'import' });
    for (const e of data.character_book?.entries || []) {
        if (!e.content) continue;
        const kind = getTemplate(e.extensions?.card_workshop_category) ? e.extensions.card_workshop_category : 'world';
        const a = addRevision(p, kind, { title: e.comment || e.name || '导入条目', content: e.content, aliases: e.keys || [] }, { source: 'import' });
        a.trigger = { ...a.trigger, constant: !!e.constant, enabled: e.enabled !== false, keys: e.keys || [], secondaryKeys: e.secondary_keys || [], order: e.insertion_order ?? 100, position: e.extensions?.position ?? (e.position === 'before_char' ? 0 : 1), depth: e.extensions?.depth ?? 4, role: e.extensions?.role ?? 0, probability: e.extensions?.probability ?? 100, selectiveLogic: e.extensions?.selectiveLogic ?? 0, scanDepth: e.extensions?.scan_depth ?? null };
    }
    p.importedExtras = { extensions: structuredClone(data.extensions || {}), regex: structuredClone(data.extensions?.regex_scripts || []) };
    // Imported executable assets remain in the backup but require deliberate re-enabling in ST.
    const disable = s => ({ ...s, enabled: false, ...(s.scripts ? { scripts: s.scripts.map(disable) } : {}) });
    if (p.importedExtras.extensions.tavern_helper?.scripts) p.importedExtras.extensions.tavern_helper.scripts = p.importedExtras.extensions.tavern_helper.scripts.map(disable);
    p.importedExtras.regex = p.importedExtras.regex.map(r => ({ ...r, disabled: true }));
    return p;
}
export async function readCardFile(file) {
    if (file.size > 30_000_000) throw new Error('角色卡文件超过 30 MB。');
    if (!/\.png$/i.test(file.name)) return fromCharacterCard(JSON.parse(await file.text()));
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer);
    if (view.byteLength < 12 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) throw new Error('不是有效 PNG。');
    const found = {};
    for (let offset = 8; offset + 12 <= bytes.length;) {
        const length = view.getUint32(offset); if (offset + 12 + length > bytes.length) throw new Error('PNG 数据不完整。');
        const type = new TextDecoder().decode(bytes.slice(offset + 4, offset + 8));
        if (type === 'tEXt') {
            const data = bytes.slice(offset + 8, offset + 8 + length), zero = data.indexOf(0);
            const key = new TextDecoder().decode(data.slice(0, zero));
            if (zero >= 0 && ['chara', 'ccv3'].includes(key)) {
                const binary = atob(new TextDecoder().decode(data.slice(zero + 1)));
                found[key] = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0))));
            }
        }
        offset += length + 12;
    }
    if (!found.ccv3 && !found.chara) throw new Error('PNG 中没有 chara / ccv3 角色数据。');
    return fromCharacterCard(found.ccv3 || found.chara);
}
