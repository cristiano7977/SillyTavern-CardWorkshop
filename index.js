import { openWorkshop } from './src/ui.js';

function mount() {
    const ctx = globalThis.SillyTavern?.getContext?.();
    if (!ctx) return;
    const settings = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
    if (settings && !document.querySelector('#cw-settings-entry')) {
        const wrapper = document.createElement('div');
        wrapper.id = 'cw-settings-entry';
        wrapper.className = 'extension_container';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'menu_button';
        button.textContent = '打开角色卡工坊';
        button.addEventListener('click', () => openWorkshop());
        wrapper.append(button);
        settings.append(wrapper);
    }
    const menu = document.querySelector('#extensionsMenu');
    if (menu && !document.querySelector('#cw-menu-entry')) {
        const item = document.createElement('div');
        item.id = 'cw-menu-entry';
        item.className = 'list-group-item flex-container flexGap5';
        item.tabIndex = 0;
        item.setAttribute('role', 'button');
        item.innerHTML = '<i class="fa-solid fa-address-card" aria-hidden="true"></i><span>角色卡工坊</span>';
        item.addEventListener('click', () => openWorkshop());
        item.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); openWorkshop(); } });
        menu.append(item);
    }
}

const ctx = globalThis.SillyTavern?.getContext?.();
if (ctx) {
    mount();
    ctx.eventSource?.on(ctx.eventTypes.APP_READY, mount);
    if (ctx.SlashCommandParser && ctx.SlashCommand) {
        ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({ name: 'card-workshop', callback: async () => { openWorkshop(); return ''; }, helpString: '打开角色卡工坊，在酒馆内制作人设、世界书和状态栏。' }));
    }
} else {
    console.error('[角色卡工坊] 请将本项目作为 SillyTavern 扩展安装。');
}
