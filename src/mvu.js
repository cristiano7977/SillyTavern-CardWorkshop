import { safeJson, uid, isRecord } from './studio-model.js';

export const MVU_VERSION = 'd8c59bf2d5981d4a0f0d5185b5b5f4cf10bcc4d6';
export const MVU_URL = `https://gcore.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@${MVU_VERSION}/artifact/bundle.js`;
const forbidden = new Set(['__proto__', 'prototype', 'constructor', '$meta', '$internal']);
export function pathParts(path) {
    if (typeof path !== 'string' || path.length > 240) throw new Error('变量路径为空或过长。');
    const parts = path.split('.');
    if (parts.some(p => !p.trim() || p !== p.trim() || forbidden.has(p) || /[\[\]\/\\~\x00-\x1f]/.test(p))) throw new Error(`变量路径无效：${path}。使用“角色.信任”这样的路径。`);
    return parts;
}
export function getPath(tree, path) { return pathParts(path).reduce((o, k) => o && Object.hasOwn(o, k) ? o[k] : undefined, tree); }
export function setPath(tree, path, value) {
    const parts = pathParts(path); let node = tree;
    for (const key of parts.slice(0, -1)) { if (!isRecord(node[key])) node[key] = {}; node = node[key]; }
    node[parts.at(-1)] = structuredClone(value);
}
export function validValue(value, type) {
    return type === 'number' ? typeof value === 'number' && Number.isFinite(value) : type === 'array' ? Array.isArray(value) : type === 'object' ? isRecord(value) : ['string', 'boolean'].includes(type) && typeof value === type;
}
function checkTree(value) {
    if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
        if (forbidden.has(key)) throw new Error(`变量值包含保留字段：${key}`);
        checkTree(child);
    }
}
export function validateVariables(variables) {
    if (!Array.isArray(variables) || !variables.length || variables.length > 100) throw new Error('MVU 需要 1～100 个变量。');
    const paths = [];
    for (const v of variables) {
        pathParts(v.path);
        if (paths.some(p => p === v.path || p.startsWith(`${v.path}.`) || v.path.startsWith(`${p}.`))) throw new Error(`变量路径重复或父子冲突：${v.path}`);
        paths.push(v.path);
        if (!validValue(v.initial, v.type)) throw new Error(`「${v.path}」初始值与类型不匹配。`);
        checkTree(v.initial);
        for (const k of ['min', 'max', 'step']) if (v[k] !== undefined && !Number.isFinite(v[k])) throw new Error(`「${v.path}」的 ${k} 必须是数字。`);
        if (v.min !== undefined && v.max !== undefined && v.min > v.max || v.step !== undefined && v.step < 0) throw new Error(`「${v.path}」范围或单轮上限无效。`);
        if (v.type === 'number' && (v.initial < (v.min ?? -Infinity) || v.initial > (v.max ?? Infinity))) throw new Error(`「${v.path}」初始值超出范围。`);
        if (v.stages !== undefined && !Array.isArray(v.stages)) throw new Error(`「${v.path}」阶段必须是数组。`);
        const stages = [...(v.stages || [])].sort((a, b) => a.min - b.min);
        for (let i = 0; i < stages.length; i++) {
            const s = stages[i];
            if (v.type !== 'number' || !Number.isFinite(s.min) || !Number.isFinite(s.max) || s.min >= s.max || !s.label || i && stages[i - 1].max > s.min) throw new Error(`「${v.path}」阶段应为不重叠的 [min,max) 数值区间。`);
        }
    }
    return variables;
}
export function initialTree(variables) {
    validateVariables(variables);
    const tree = { $meta: { strictSet: true } };
    for (const v of variables) setPath(tree, v.path, v.initial);
    return tree;
}
// Self-contained: this exact function is embedded in the character-local guard script.
export function enforceVariables(tree, before, definitions) {
    const read = (obj, keys) => keys.reduce((o, k) => o && Object.hasOwn(o, k) ? o[k] : undefined, obj);
    for (const d of definitions) {
        const keys = d.path.split('.');
        const old = read(before, keys), next = read(tree, keys);
        const matches = value => d.type === 'number' ? typeof value === 'number' && Number.isFinite(value) : d.type === 'array' ? Array.isArray(value) : d.type === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value) : typeof value === d.type;
        let value = matches(next) ? next : matches(old) ? old : d.initial;
        if (d.type === 'number') {
            if (before && typeof old === 'number' && Number.isFinite(old) && d.step !== undefined) value = Math.max(old - d.step, Math.min(old + d.step, value));
            value = Math.max(d.min ?? -Infinity, Math.min(d.max ?? Infinity, value));
        }
        let node = tree;
        for (const k of keys.slice(0, -1)) { if (!node[k] || typeof node[k] !== 'object' || Array.isArray(node[k])) node[k] = {}; node = node[k]; }
        node[keys.at(-1)] = JSON.parse(JSON.stringify(value));
    }
    return tree;
}
export function stageFor(variable, value) { return (variable.stages || []).find(s => typeof value === 'number' && value >= s.min && value < s.max); }
export function updateBlock(overrides, mvu) {
    const entries = Object.entries(overrides || {});
    if (!entries.length) return '';
    validateVariables(mvu.variables);
    for (const [path, value] of entries) {
        const v = mvu.variables.find(x => x.path === path);
        if (!v || !validValue(value, v.type)) throw new Error(`开场覆盖的路径或类型无效：${path}`);
        if (v.type === 'number' && (value < (v.min ?? -Infinity) || value > (v.max ?? Infinity))) throw new Error(`开场覆盖超出变量范围：${path}`);
        checkTree(value);
    }
    if (mvu.dialect === 'legacy') return `<UpdateVariable>\n${entries.map(([path, value]) => `_.set(${JSON.stringify(path)}, ${JSON.stringify(value)});`).join('\n')}\n</UpdateVariable>`;
    return `<UpdateVariable>\n<JSONPatch>\n${JSON.stringify(entries.map(([path, value]) => ({ op: 'replace', path: '/' + pathParts(path).join('/'), value })), null, 2)}\n</JSONPatch>\n</UpdateVariable>`;
}
export function simulateUpdate(text, mvu, base = initialTree(mvu.variables)) {
    validateVariables(mvu.variables);
    if (typeof text !== 'string' || text.length > 200000) throw new Error('试算输入过长或无效。');
    const block = text.match(/<UpdateVariable>([\s\S]*?)<\/UpdateVariable>/i)?.[1] ?? text;
    const patch = block.match(/<JSONPatch>([\s\S]*?)<\/JSONPatch>/i)?.[1];
    let operations;
    if (patch !== undefined || block.trim().startsWith('[')) {
        operations = JSON.parse(patch ?? block);
        if (!Array.isArray(operations)) throw new Error('JSON Patch 必须是数组。');
    } else {
        operations = []; let remaining = block.trim();
        while (remaining) {
            const match = remaining.match(/^_\.set\(\s*("(?:\\.|[^"\\])*")\s*,\s*([^\n]*?)\s*\);?\s*(?:\n|$)/);
            if (!match) throw new Error('旧式试算仅接受每行一个 _.set("路径", JSON值);，不执行脚本或表达式。');
            const path = JSON.parse(match[1]);
            operations.push({ op: 'replace', path: '/' + pathParts(path).join('/'), value: JSON.parse(match[2]) });
            remaining = remaining.slice(match[0].length).trim();
        }
    }
    const next = structuredClone(base);
    for (const op of operations) {
        if (!isRecord(op) || op.op !== 'replace' || typeof op.path !== 'string' || !op.path.startsWith('/') || !Object.hasOwn(op, 'value')) throw new Error('试算只支持已声明变量的 replace 操作。');
        const path = op.path.slice(1).split('/').map(s => s.replace(/~1/g, '/').replace(/~0/g, '~')).join('.');
        pathParts(path);
        if ('/' + pathParts(path).join('/') !== op.path || !mvu.variables.some(v => v.path === path)) throw new Error(`未声明或不支持的变量路径：${op.path}`);
        checkTree(op.value); setPath(next, path, op.value);
    }
    if (mvu.guard) enforceVariables(next, base, mvu.variables);
    return { before: base, after: next, changes: mvu.variables.map(v => ({ path: v.path, before: getPath(base, v.path), after: getPath(next, v.path), stage: stageFor(v, getPath(next, v.path))?.label || '' })).filter(x => JSON.stringify(x.before) !== JSON.stringify(x.after)) };
}
export const regexScript = (name, findRegex, replaceString, flags = {}) => ({ id: uid(), scriptName: name, findRegex, replaceString, trimStrings: [], placement: [2], disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null, ...flags });
const script = (name, content, info) => ({ type: 'script', enabled: true, id: uid(), name, content, info, button: { enabled: false, buttons: [] }, data: {}, export_with: { data: true, button: true } });
export function mvuAssets(mvu) {
    const tree = initialTree(mvu.variables);
    const numeric = mvu.variables.find(v => v.type === 'number') || mvu.variables[0];
    const sample = updateBlock({ [numeric.path]: numeric.initial }, mvu);
    const rules = `变量是剧情的记录，只有实际发生的事情才更新，不代替 {{user}} 决定行动。只修改已声明路径，保留其他字段。路径相对 stat_data 根目录。\n${mvu.variables.map(v => `- ${v.path} (${v.type})：${v.description || ''}\n  初始：${JSON.stringify(v.initial)}；更新：${v.update || '按已发生的情节变化。'}${v.type === 'number' ? `；范围 ${v.min ?? '无下限'}～${v.max ?? '无上限'}，单轮变化不超过 ${v.step ?? '未限定'}` : ''}\n${(v.stages || []).map(s => `  [${s.min},${s.max}) ${s.label}：${s.behavior || ''}`).join('\n')}`).join('\n')}\n每轮回复正文后输出一个 UpdateVariable 块，${mvu.dialect === 'legacy' ? '使用 _.set("路径", JSON值);，不用表达式，不用旧值参数。' : '使用 JSONPatch 数组，只使用 replace，完整路径以 / 开头，值类型与定义一致。'} 没变化时输出空${mvu.dialect === 'legacy' ? '块' : '数组'}。不要输出内部推理，不自行生成状态栏 HTML。格式示例（值必须依据当轮剧情）：\n${sample}`;
    const scripts = [];
    if (mvu.engine === 'bundled') scripts.push(script('工坊 · MVU 框架加载', `if (!parent.Mvu) { await import(${safeJson(MVU_URL)}); }`, '固定版本的官方 MVU；需要网络和酒馆助手 >= 3.4.17。若已全局安装 MVU，请删除此加载脚本，避免重复运行。'));
    if (mvu.guard) scripts.push(script('工坊 · 变量类型与幅度保护', `await waitGlobalInitialized('Mvu');\nconst definitions = ${safeJson(mvu.variables)};\nconst enforce = ${enforceVariables.toString()};\neventOn(Mvu.events.VARIABLE_INITIALIZED, data => { if(data?.stat_data) enforce(data.stat_data, null, definitions); });\neventOn(Mvu.events.VARIABLE_UPDATE_ENDED, (data, before) => { if(data?.stat_data) enforce(data.stat_data, before?.stat_data, definitions); });`, '在 MVU 写回前约束已声明变量的类型、范围和单轮变化。阶段表现由提示词指导。'));
    return { tree, rules, current: '<status_current_variable>\n{{get_message_variable::stat_data}}\n</status_current_variable>', scripts, regex: [
        regexScript('工坊 · 隐藏变量更新', '/<UpdateVariable>[\\s\\S]*?<\\/UpdateVariable>/gi', '', { promptOnly: true }),
        regexScript('工坊 · 不发送状态占位符', '/<StatusPlaceHolderImpl\\s*\\/?>/gi', '', { markdownOnly: false, promptOnly: true }),
    ] };
}
