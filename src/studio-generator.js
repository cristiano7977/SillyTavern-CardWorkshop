import { clone, parseModelJson } from './core.js';
import { uid, activeRevision, normalizeProposal } from './studio-model.js';
import { validateVariables } from './mvu.js';
import { studioPrompt, STUDIO_SYSTEM } from './studio-prompts.js';

export function parseStudioResult(raw, meta) {
    if (['discuss', 'release'].includes(meta.mode)) {
        if (typeof raw !== 'string' || !raw.trim()) throw new Error('模型返回了空文本。');
        return raw;
    }
    const data = parseModelJson(raw);
    if (meta.mode === 'variables') {
        validateVariables(data.variables);
        if (!Array.isArray(data.fields) || !data.fields.length || data.fields.length > 30 || data.fields.some(f => !f.label || !data.variables.some(v => v.path === f.path))) throw new Error('变量方案的状态栏字段无效或没有绑定变量。');
        return { variables: data.variables, fields: data.fields.map(f => ({ ...f, id: uid() })) };
    }
    return normalizeProposal(data, meta.kind);
}
export async function generateStudio({ project, mode = 'create', generate, changed = () => {}, progress = () => {}, cancelled = () => false }) {
    const p = project;
    const meta = { mode, kind: p.composer.kind, target: mode === 'create' ? p.composer.target : '', instruction: p.composer.request };
    const target = p.assets.find(a => a.id === meta.target);
    meta.baseRevision = target ? activeRevision(target).id : '';
    const count = mode === 'create' && !target ? Math.max(1, Math.min(5, Number(p.composer.count) || 1)) : 1;
    // Validate before saving the message; prompt includes the current request once.
    studioPrompt(p, { ...meta, request: meta.instruction });
    p.messages.push({ id: uid(), role: 'user', content: meta.instruction || `创作${meta.kind}`, at: Date.now() }); changed();
    for (let i = 0; i < count; i++) {
        if (cancelled()) break;
        progress(i + 1, count);
        const raw = await generate({ prompt: studioPrompt(p, { ...meta, request: meta.instruction + (count > 1 ? `\n这是第 ${i + 1}/${count} 个独立成果，与之前的待采用结果区别开。已有待采用名称：${p.pending.map(x => x.value?.title || '').join('、')}` : '') }), systemPrompt: STUDIO_SYSTEM, responseLength: Math.max(1024, Math.min(32768, Number(p.brief.responseLength) || 8192)), trimNames: false });
        p.raw = { text: typeof raw === 'string' ? raw : JSON.stringify(raw), meta: clone(meta) }; changed();
        if (cancelled()) break;
        const value = parseStudioResult(raw, meta);
        if (mode === 'discuss' || mode === 'release') {
            p.messages.push({ id: uid(), role: 'assistant', content: value, at: Date.now() });
            if (mode === 'release') p.releaseText = value;
        } else {
            p.pending.push({ ...clone(meta), id: uid(), value, createdAt: Date.now() });
            p.messages.push({ id: uid(), role: 'assistant', content: mode === 'variables' ? '已设计变量方案，请在待采用区检查后采用。' : `已写好「${value.title}」，请在待采用区比较后采用。\n${value.summary}`, at: Date.now() });
        }
        p.raw = null; changed();
    }
}
