import { toCard, toWorldInfo, auditProject } from './core.js';
import { compileCard, compileWorld, auditStudio } from './studio-export.js';

export function context() {
    const ctx = globalThis.SillyTavern?.getContext?.();
    if (!ctx) throw new Error('角色卡工坊需要在 SillyTavern 内运行。');
    return ctx;
}

// generateRaw expands ST macros before sending. Authoring must retain literal macros
// and must never execute a setvar/getvar macro found in the author's source material.
export function prepareRawGeneration(options) {
    const source = JSON.stringify(options);
    let prefix = '⟪CW:', suffix = ':CW⟫';
    while (source.includes(prefix) || source.includes(suffix)) { const tag = globalThis.crypto.randomUUID(); prefix = `⟪CW${tag}:`; suffix = `:CW${tag}⟫`; }
    const encode = text => {
        if (typeof text !== 'string') return text;
        let result = '', depth = 0;
        for (let i = 0; i < text.length; i++) {
            const pair = text.slice(i, i + 2);
            if (pair === '{{') { result += prefix; depth++; i++; }
            else if (pair === '}}' && depth > 0) { result += suffix; depth--; i++; }
            else result += text[i];
        }
        return result;
    };
    const prompt = Array.isArray(options.prompt) ? options.prompt.map(m => ({ ...m, content: encode(m.content) })) : encode(options.prompt);
    const systemPrompt = encode(options.systemPrompt || '') + `\n占位符约定：${prefix}char${suffix} 是角色占位符，${prefix}user${suffix} 是玩家占位符。${prefix} 与 ${suffix} 代表宏的左右双花括号。创作及引用时保留这种写法，工坊会在保存结果时自动还原；其他宏同理。不要把占位符写成当前聊天对象的名字。`;
    return { options: { ...options, prompt, systemPrompt, ...(options.prefill ? { prefill: encode(options.prefill) } : {}) }, decode: value => typeof value === 'string' ? value.replaceAll(prefix, '{{').replaceAll(suffix, '}}') : value };
}

export async function generate(options) {
    const ctx = context();
    if (typeof ctx.generateRaw !== 'function') throw new Error('当前酒馆版本没有 generateRaw 接口，请更新酒馆。');
    if (ctx.onlineStatus === 'no_connection') throw new Error('请先在酒馆连接模型 API，再开始生成。');
    const prepared = prepareRawGeneration(options);
    return prepared.decode(await ctx.generateRaw(prepared.options));
}

export async function ensureHostIdle() {
    const host = await import('/script.js');
    if (host.isGenerating?.() || host.is_send_press) throw new Error('酒馆正在生成聊天回复，请等回复结束后再使用工坊。');
}

export function download(filename, data, type = 'application/json') {
    const blob = new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2)], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function importToTavern(project, { getContext = context, request = fetch, refreshWorlds = () => import('/scripts/world-info.js').then(m => m.updateWorldInfoList()) } = {}) {
    const errors = (project.version === 2 ? auditStudio(project) : auditProject(project)).filter(x => x.level === 'error');
    if (errors.length) throw new Error(errors.map(x => x.message).join('\n'));
    const ctx = getContext();
    const card = project.version === 2 ? compileCard(project) : toCard(project);
    const world = project.version === 2 ? compileWorld(project) : toWorldInfo(project);
    // Always create a fresh book, never overwrite a same-named existing project.
    const suffix = globalThis.crypto.randomUUID();
    const worldName = `${card.data.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 48)}-工坊-${suffix}`;
    let worldCreated = false;
    if (Object.keys(world.entries).length) {
        const result = await request('/api/worldinfo/edit', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ name: worldName, data: world }) });
        if (!result.ok) throw new Error(`世界书保存失败（HTTP ${result.status}），角色尚未导入。`);
        worldCreated = true;
        card.data.extensions.world = worldName;
        card.data.character_book.name = worldName;
    }
    const form = new FormData();
    form.append('avatar', new File([JSON.stringify(card)], 'card-workshop.json', { type: 'application/json' }));
    form.append('file_type', 'json');
    form.append('user_name', ctx.name1 || 'User');
    const headers = new Headers(ctx.getRequestHeaders());
    headers.delete('Content-Type'); // Browser must add the multipart boundary.
    let avatar;
    try {
        const response = await request('/api/characters/import', { method: 'POST', headers, body: form });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (data.error || !data.file_name) throw new Error('服务器未返回角色文件名');
        avatar = `${data.file_name}.png`;
    } catch (error) {
        throw new Error(`角色导入未确认成功：${error.message}。${worldCreated ? `配套世界书已保存为「${worldName}」。` : ''}若发生网络中断，请先查看角色列表再决定是否重试。`);
    }
    const warnings = [];
    // A refresh failure must not be presented as an import failure and invite duplicate imports.
    try { await refreshWorlds(); await ctx.getCharacters(); }
    catch { warnings.push('角色已保存，但列表刷新失败；请刷新酒馆页面。'); }
    return { avatar, worldName: worldCreated ? worldName : null, warnings };
}
