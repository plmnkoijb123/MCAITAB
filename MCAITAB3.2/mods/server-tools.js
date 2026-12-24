// All Rights Reserved
// Copyright (c) 2026 Green_LeavesS
// This file is part of 像素世界 3.2; see LICENSE for the full license text.

// 服务器示例插件
(function mcServerTools() {
    const modId = MC.currentModId || 'server-tools';
    MC.registerModCommand(modId, 'greet', (args) => {
        const who = (args && args.join(' ').trim()) || (MC.state.playerName || '玩家');
        MC.chat(`👋 你好，${who}！这是由服务器插件 server-tools 发出的问候。`);
    });
    MC.registerModCommand(modId, 'find', (args) => {
        const type = String((args && args[0]) || '').toLowerCase();
        if (!type) { MC.chat('用法: /mod server-tools find <方块ID>'); return; }
        if (!MC.ITEMS[type]) { MC.chat('❌ 未知方块/物品: ' + type); return; }
        let n = 0, chunks = 0;
        try {
            for (const c of MC.world.chunks().values()) {
                chunks++;
                if (!c.blocks) continue;
                for (const v of c.blocks.values()) if (v === type) n++;
            }
        } catch (e) { MC.chat('扫描失败: ' + e.message); return; }
        MC.chat(`🔎 已加载的 ${chunks} 个区块中找到 ${n} 个 ${type}`);
    });
    MC.registerModCommand(modId, 'online', () => {
        if (!MC.online) { MC.chat('未连接联机服务器'); return; }
        MC.chat(`🌐 ${MC.online.status} · 在线 ${MC.online.count} 人: ${(MC.online.names || []).join(', ')}`);
    });
    MC.registerCommand({
        name: 'serverinfo', aliases: ['sinfo'], category: '服务器',
        description: '显示当前服务器插件与在线人数', usage: '/serverinfo',
        execute: () => {
            const online = MC.online ? `${MC.online.status} · ${MC.online.count} 人` : '未连接';
            MC.chat(`🖥️ 像素世界服务器 · 模式 ${MC.MODES[MC.state.mode].name} · 在线 ${online}`);
            MC.chat(`🧩 服务器插件/规则已加载；当前区块 ${MC.world.chunks().size} 个，玩家 ${MC.state.playerName}`);
        }
    });
})();
