import { clone, CATEGORIES, normalizeCharacter, normalizeEntry, normalizeStatus, parseModelJson } from './core.js';
import { SYSTEM_PROMPT, characterPrompt, worldPrompt, statusPrompt, entryPrompt } from './prompts.js';

export function makePlan(brief) {
    const selected = [...new Set(brief.categories)].filter(id => CATEGORIES.some(c => c.id === id));
    if (!selected.length) throw new Error('请至少选择一种世界书类别。');
    const count = Math.max(selected.length, Math.min(40, Math.max(1, Number(brief.count) || 12)));
    // Background/rules only occur once; the remaining slots go to concrete people/places/events.
    const repeatable = selected.filter(id => !CATEGORIES.find(c => c.id === id).constant);
    const plan = [...selected];
    while (plan.length < count && repeatable.length) plan.push(repeatable[(plan.length - selected.length) % repeatable.length]);
    return plan;
}

export function applyResponse(project, meta, data) {
    const next = clone(project);
    if (meta.kind === 'character') next.character = normalizeCharacter(data);
    else if (meta.kind === 'status') next.status = { ...normalizeStatus(data), enabled: project.status.enabled, theme: project.status.theme };
    else {
        if (!Array.isArray(data.entries) || data.entries.length !== meta.plan.length) throw new Error(`本批应返回 ${meta.plan.length} 条世界书，实际返回 ${data.entries?.length ?? 0} 条。请修正原始结果或重新生成。`);
        const entries = data.entries.map((entry, i) => normalizeEntry(entry, i, meta.plan[i]));
        if (meta.kind === 'entry') {
            const index = next.entries.findIndex(e => e.id === meta.id);
            if (index < 0) throw new Error('待润色条目已不存在。');
            // Polishing is content-only: preserve deliberate trigger choices made by the author.
            next.entries[index] = { ...next.entries[index], content: entries[0].content };
        } else {
            if (meta.replace) next.entries = [];
            if (next.entries.length + entries.length > 200) throw new Error('最多支持 200 条世界书，请先整理现有条目。');
            next.entries.push(...entries);
            next.entries.forEach((entry, i) => { entry.id = i; });
        }
    }
    return next;
}

/** Checkpoint after each valid response. Cancellation never discards previous completed batches. */
export async function generateProject({ project, mode, entryId, generate, onCheckpoint, onProgress, onRaw, cancelled = () => false }) {
    let current = clone(project);
    if (!current.brief.idea.trim()) throw new Error('先写一点创作想法，再开始生成。');
    const steps = [];
    if (mode === 'full' || mode === 'character') steps.push({ kind: 'character', label: '编写角色人设', prompt: characterPrompt });
    if (mode === 'full' || mode === 'world') {
        const plan = makePlan(current.brief);
        for (let i = 0; i < plan.length; i += 3) {
            const batch = plan.slice(i, i + 3);
            steps.push({ kind: 'world', plan: batch, replace: mode === 'full' && i === 0, label: `世界书 ${i + 1}～${i + batch.length} / ${plan.length}`, prompt: p => worldPrompt(p, batch) });
        }
    }
    if ((mode === 'full' && current.status.enabled) || mode === 'status') steps.push({ kind: 'status', label: '设计状态栏', prompt: statusPrompt });
    if (mode === 'entry') {
        const entry = current.entries.find(e => e.id === entryId);
        if (!entry) throw new Error('请选择一个条目。');
        steps.push({ kind: 'entry', id: entryId, plan: [entry.category], label: `润色「${entry.title}」`, prompt: p => entryPrompt(p, entry) });
    }
    if (!steps.length) throw new Error('没有可执行的生成步骤。');
    for (let i = 0; i < steps.length; i++) {
        if (cancelled()) return { project: current, cancelled: true };
        const { prompt, ...meta } = steps[i];
        onProgress?.({ index: i + 1, total: steps.length, label: meta.label });
        const raw = await generate({ prompt: prompt(current), systemPrompt: SYSTEM_PROMPT, responseLength: current.brief.responseLength, trimNames: false });
        onRaw?.({ raw: typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2), meta });
        if (cancelled()) return { project: current, cancelled: true };
        current = applyResponse(current, meta, parseModelJson(raw));
        onCheckpoint?.(clone(current));
    }
    return { project: current, cancelled: false };
}
