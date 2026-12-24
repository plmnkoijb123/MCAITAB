// All Rights Reserved
// Copyright (c) 2026 Green_LeavesS
// This file is part of 像素世界 3.2; see LICENSE for the full license text.

// ============================================================
// 像素世界 3.2 联机模块（由 server.mjs 通过 /mods/index.json 加载）
// 功能：在线玩家位置面板、位置/维度/皮肤同步、皮肤 3D 标记、全局聊天、方块改动实时同步、服务器世界快照
// ============================================================
(function mcOnlineMod() {
    // 皮肤目录优先使用客户端内置的 MC.SKINS；这里保留一份兜底，保证联机模块可单独使用。
    const FALLBACK_SKINS = {
        steve:  { name: '经典史蒂夫', icon: '🧍', body: 0x3b8f5a, head: 0xd9a066, accent: 0x63d2ff },
        alex:   { name: '艾莉克斯', icon: '🎀', body: 0x35a79c, head: 0xf2c9a0, accent: 0xff9fb5 },
        ninja:  { name: '忍者',     icon: '🥷', body: 0x2f3640, head: 0x1e272e, accent: 0x9aa7b8 },
        robot:  { name: '机器人',   icon: '🤖', body: 0x8fa3b8, head: 0xd7e3f0, accent: 0x63d2ff },
        creeper:{ name: '苦力怕',   icon: '💚', body: 0x4bab4f, head: 0x7ed957, accent: 0x2e7d32 },
        gold:   { name: '黄金王者', icon: '👑', body: 0xe1b341, head: 0xffe29a, accent: 0xffd166 },
        sakura: { name: '樱花',     icon: '🌸', body: 0xff9ec4, head: 0xffe4ef, accent: 0xff5fa8 },
        shadow: { name: '暗影',     icon: '🌑', body: 0x3a2d5c, head: 0x5b4b8a, accent: 0xb388ff }
    };
    const SKINS = (MC.SKINS && typeof MC.SKINS === 'object' && Object.keys(MC.SKINS).length) ? MC.SKINS : FALLBACK_SKINS;
    function normalizeSkin(id) {
        const s = String(id || '').trim().toLowerCase();
        return Object.prototype.hasOwnProperty.call(SKINS, s) ? s : 'steve';
    }
    function skinInfo(id) { return SKINS[normalizeSkin(id)] || FALLBACK_SKINS.steve; }
    let savedSkin = 'steve';
    try { savedSkin = localStorage.getItem('mc31_player_skin') || 'steve'; } catch (_) {}
    const ONLINE = {
        status: '连接中…', connected: false, count: 0, names: [], latency: 0,
        players: new Map(), id: null, room: 'main', color: 0x4dabf7, command: null,
        protocol: '在线', role: 'player', worldSeed: null, worldPreset: 'normal',
        skin: normalizeSkin(savedSkin), skins: SKINS
    };
    try { ONLINE.room = localStorage.getItem('mc31_online_room') || 'main'; } catch (_) {}
    function normalizeBase(v) {
        let s = String(v || '').trim(); if (!s) return '';
        if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
        try { const u = new URL(s); return (u.origin + '/').replace(/\/+$/, '') + '/'; } catch (_) { return ''; }
    }
    function baseUrl() {
        try { if (MC.getServerBase) { const b = normalizeBase(MC.getServerBase()); if (b) return b; } } catch (_) {}
        try { if (/^https?:/i.test(location.protocol)) return normalizeBase(location.origin); } catch (_) {}
        try { const s = localStorage.getItem('mc31_online_server'); if (s) return normalizeBase(s); } catch (_) {}
        return 'http://localhost:8080/';
    }
    function apiUrl(path) { return baseUrl() + String(path || '').replace(/^\/+/, ''); }
    ONLINE.base = baseUrl();
    MC.online = ONLINE;
    const markers = new Map(); // id -> {group, body, sprite, spriteTex}
    let es = null, joined = false, reconnecting = false, applyingRemote = false;
    let pendingEdits = [], flushT = 0, posT = 0, reconnectT = 0, panelT = 0;
    const badge = document.createElement('div');
    badge.className = 'mc-online-badge';
    badge.textContent = '🌐 联机：连接中…';
    document.body.appendChild(badge);
    let myName = '';
    try { myName = localStorage.getItem('mc31_player_name') || ''; } catch (_) {}
    if (!myName) myName = MC.state.playerName || '玩家';
    // 每个标签页稳定的重连令牌（sessionStorage 按标签页隔离；本地重连/切换服务器时复用玩家名与 id）
    let clientToken = '';
    try {
        clientToken = sessionStorage.getItem('mc31_online_token') || '';
        if (!clientToken) {
            clientToken = (window.crypto && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : ('tok_' + Math.random().toString(36).slice(2) + Date.now().toString(36));
            sessionStorage.setItem('mc31_online_token', clientToken);
        }
    } catch (_) {
        clientToken = 'tok_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
    const roomQs = () => 'room=' + encodeURIComponent(ONLINE.room);
    // 在线玩家位置面板：显示自己的实时坐标与其他玩家服务器位置、维度、皮肤。
    let panelCollapsed = false;
    try { panelCollapsed = localStorage.getItem('mc31_online_panel_collapsed') === '1'; } catch (_) {}
    try { const oldPanel = document.getElementById('mc-online-players'); if (oldPanel) oldPanel.remove(); } catch (_) {}
    const playerPanel = document.createElement('div');
    playerPanel.id = 'mc-online-players';
    playerPanel.className = 'mc-online-players';
    playerPanel.style.display = 'none';
    playerPanel.innerHTML = '<div class="mc-op-head"><span class="mc-op-title">👥 玩家位置 <span class="mc-op-count"></span></span><span class="mc-op-room"></span><button type="button" class="mc-op-toggle" aria-label="展开或收起玩家位置面板"></button></div><div class="mc-op-list"></div>';
    document.body.appendChild(playerPanel);
    const playerPanelList = playerPanel.querySelector('.mc-op-list');
    const playerPanelRoom = playerPanel.querySelector('.mc-op-room');
    const playerPanelCount = playerPanel.querySelector('.mc-op-count');
    const playerPanelToggle = playerPanel.querySelector('.mc-op-toggle');
    if (playerPanelToggle) playerPanelToggle.addEventListener('click', () => {
        panelCollapsed = !panelCollapsed;
        try { localStorage.setItem('mc31_online_panel_collapsed', panelCollapsed ? '1' : '0'); } catch (_) {}
        renderPlayerPanel();
    });

    function setBadge() {
        const extra = ONLINE.connected ? ` · 在线 ${ONLINE.count} 人` : '';
        badge.textContent = `🌐 联机：${ONLINE.status}${extra} · 房间 ${ONLINE.room}`;
        badge.style.borderLeft = ONLINE.connected ? '4px solid #4fc46a' : '4px solid #e05a5a';
        try { if (typeof MC.updateMainMenu === 'function') MC.updateMainMenu(); } catch (_) {}
        renderPlayerPanel();
    }
    function refreshPlayers() {
        ONLINE.players.forEach((p, id) => { if (id === ONLINE.id) ONLINE.players.delete(id); });
        ONLINE.count = ONLINE.players.size + 1;
        ONLINE.names = [myName, ...[...ONLINE.players.values()].map(p => p.name)];
        setBadge();
    }
    function api(path, opts) {
        return fetch(apiUrl(path), opts).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    }
    function postAct(action, data) {
        if (!ONLINE.connected || !ONLINE.id) return Promise.resolve();
        return fetch(apiUrl('/api/act'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playerId: ONLINE.id, room: ONLINE.room, action, data }) }).catch(() => {});
    }
    function escapePlayerHtml(s) {
        return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    }
    function dimensionLabel(dim) {
        return ({ overworld: '主世界', nether: '下界', end: '末地' })[dim] || '主世界';
    }
    function coordText(v) {
        const n = Number(v);
        return Number.isFinite(n) ? (Math.round(n * 10) / 10).toFixed(1) : '0.0';
    }
    function colorHex(v) {
        const n = Number.isFinite(Number(v)) ? (Number(v) >>> 0) : 0x4dabf7;
        return '#' + (n & 0xffffff).toString(16).padStart(6, '0');
    }
    function renderPlayerPanel() {
        if (!playerPanel) return;
        if (!ONLINE.connected) { playerPanel.style.display = 'none'; return; }
        playerPanel.style.display = '';
        playerPanel.classList.toggle('collapsed', panelCollapsed);
        if (playerPanelToggle) playerPanelToggle.textContent = panelCollapsed ? '展开' : '收起';
        const selfPos = (MC.camera && MC.camera.position) || { x: 0, y: 0, z: 0 };
        const selfDim = (MC.getDimension ? MC.getDimension() : 'overworld');
        const rows = [{ name: myName + '（你）', skin: skinInfo(ONLINE.skin), color: ONLINE.color, x: selfPos.x, y: selfPos.y, z: selfPos.z, dim: selfDim, self: true }];
        ONLINE.players.forEach(p => {
            if (!p || p.id === ONLINE.id) return;
            rows.push({ name: p.name || '玩家', skin: skinInfo(p.skin), color: p.color, x: p.x, y: p.y, z: p.z, dim: p.dim || 'overworld', self: false });
        });
        if (playerPanelRoom) playerPanelRoom.textContent = '房间 ' + ONLINE.room;
        if (playerPanelCount) playerPanelCount.textContent = '· ' + rows.length + ' 人';
        if (playerPanelList) {
            playerPanelList.innerHTML = rows.map(r =>
                `<div class="mc-op-row${r.self ? ' self' : ''}">` +
                `<span class="mc-op-skin" style="--mc-skin:${colorHex(r.skin.body)}" title="${escapePlayerHtml(r.skin.name)}">${escapePlayerHtml(r.skin.icon)}</span>` +
                `<span class="mc-op-main"><span class="mc-op-name" style="color:${colorHex(r.color)}">${escapePlayerHtml(r.name)}</span>` +
                `<span class="mc-op-pos">X ${coordText(r.x)} · Y ${coordText(r.y)} · Z ${coordText(r.z)} · ${dimensionLabel(r.dim)}</span></span></div>`
            ).join('');
        }
    }
    function nameTexture(name, color) {
        const c = document.createElement('canvas'); c.width = 256; c.height = 64;
        const ctx = c.getContext('2d');
        ctx.fillStyle = 'rgba(8,12,18,0.72)';
        ctx.fillRect(0, 10, 256, 44);
        ctx.strokeStyle = '#' + (color || 0xffffff).toString(16).padStart(6, '0');
        ctx.lineWidth = 3; ctx.strokeRect(1.5, 11.5, 253, 41);
        ctx.font = 'bold 28px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(String(name).slice(0, 14), 128, 33);
        const tex = new THREE.CanvasTexture(c);
        tex.minFilter = THREE.LinearFilter;
        return tex;
    }
    function ensureMarker(id, p) {
        let mk = markers.get(id);
        const serverColor = (typeof p.color === 'number') ? p.color : 0x4dabf7;
        const skinId = String(p.skin || 'steve');
        const hasSkin = Object.prototype.hasOwnProperty.call(SKINS, skinId);
        const info = skinInfo(skinId);
        const bodyColor = hasSkin ? info.body : serverColor;
        const headColor = hasSkin ? info.head : 0xf2d6b3;
        if (!mk) {
            const group = new THREE.Group();
            const body = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.8, 0.62), new THREE.MeshLambertMaterial({ color: bodyColor }));
            body.position.y = 0.9; group.add(body);
            const head = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.56, 0.56), new THREE.MeshLambertMaterial({ color: headColor }));
            head.position.y = 1.95; group.add(head);
            const accent = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.66), new THREE.MeshLambertMaterial({ color: serverColor }));
            accent.position.y = 1.35; group.add(accent);
            const tex = nameTexture(p.name, serverColor);
            const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
            sprite.scale.set(2.4, 0.6, 1); sprite.position.y = 2.65; group.add(sprite);
            MC.scene.add(group);
            mk = { group, body, head, accent, sprite, tex, skin: null, name: null, color: null };
            markers.set(id, mk);
        }
        if (mk.skin !== skinId || mk.name !== p.name || mk.color !== serverColor) {
            mk.body.material.color.setHex(bodyColor);
            mk.head.material.color.setHex(headColor);
            mk.accent.material.color.setHex(serverColor);
            const oldTex = mk.tex;
            mk.tex = nameTexture(p.name, serverColor);
            mk.sprite.material.map = mk.tex;
            mk.sprite.material.needsUpdate = true;
            try { if (oldTex && oldTex.dispose) oldTex.dispose(); } catch (_) {}
            mk.skin = skinId; mk.name = p.name; mk.color = serverColor;
        }
        mk.group.userData = { id, name: p.name, skin: skinId, dim: p.dim || 'overworld' };
        return mk;
    }
    function removeMarker(id) {
        const mk = markers.get(id); if (!mk) return;
        try { MC.scene.remove(mk.group); } catch (_) {}
        for (const part of [mk.body, mk.head, mk.accent]) { try { if (part) { part.geometry.dispose(); part.material.dispose(); } } catch (_) {} }
        try { if (mk.sprite && mk.sprite.material) mk.sprite.material.dispose(); } catch (_) {}
        try { mk.tex.dispose(); } catch (_) {}
        markers.delete(id);
    }
    function updateMarkers() {
        const dim = (MC.getDimension ? MC.getDimension() : 'overworld');
        for (const id of [...markers.keys()]) if (!ONLINE.players.has(id)) removeMarker(id);
        ONLINE.players.forEach((p, id) => {
            if (id === ONLINE.id) return;
            const mk = ensureMarker(id, p);
            mk.group.position.set(Number(p.x) || 0, Math.max(0, Number(p.y) || 0) - 0.2, Number(p.z) || 0);
            mk.group.visible = (p.dim || 'overworld') === dim;
        });
    }
    function updateAllPlayers(list) {
        ONLINE.players.clear();
        for (const p of (list || [])) if (p && p.id && p.id !== ONLINE.id) ONLINE.players.set(p.id, p);
        refreshPlayers();
        updateMarkers();
    }
    function connectSSE() {
        if (es) { try { es.close(); } catch (_) {} es = null; }
        if (!ONLINE.id) return;
        es = new EventSource(apiUrl('/api/events?playerId=' + encodeURIComponent(ONLINE.id) + '&' + roomQs()));
        es.addEventListener('hello', (ev) => {
            try {
                const d = JSON.parse(ev.data);
                ONLINE.connected = true; ONLINE.status = '在线';
                if (d.role) { ONLINE.role = d.role; MC.state.serverRole = d.role; if (MC.emit) MC.emit('online:role', { role: d.role }); }
                if (d.you) { myName = d.you.name; ONLINE.color = d.you.color; if (d.you.skin) ONLINE.skin = normalizeSkin(d.you.skin); }
                updateAllPlayers(d.players || []);
            } catch (_) {}
            setBadge();
            MC.chat('🌐 已连接联机服务器，房间：' + ONLINE.room);
        });
        es.addEventListener('players', (ev) => {
            try { updateAllPlayers(JSON.parse(ev.data).players || []); } catch (_) {}
        });
        es.addEventListener('chat', (ev) => {
            try {
                const d = JSON.parse(ev.data);
                MC.chat(`🌐 ${d.name}: ${d.text}`);
            } catch (_) {}
        });
        es.addEventListener('pos', (ev) => {
            try {
                const d = JSON.parse(ev.data);
                if (d.id === ONLINE.id) return;
                const p = ONLINE.players.get(d.id) || { id: d.id, name: d.name, color: d.color, skin: d.skin || 'steve' };
                Object.assign(p, d);
                ONLINE.players.set(d.id, p);
                const mk = ensureMarker(d.id, p);
                mk.group.position.set(Number(d.x) || 0, Math.max(0, Number(d.y) || 0) - 0.2, Number(d.z) || 0);
                mk.group.visible = (d.dim || 'overworld') === (MC.getDimension ? MC.getDimension() : 'overworld');
                renderPlayerPanel();
            } catch (_) {}
        });
        es.addEventListener('act', (ev) => {
            try {
                const d = JSON.parse(ev.data);
                if (d.action === 'edits' && d.data && Array.isArray(d.data.edits)) {
                    const curDim = (MC.getDimension ? MC.getDimension() : 'overworld');
                    if (d.data.dim && d.data.dim !== curDim) return;
                    applyingRemote = true;
                    for (const e of d.data.edits) {
                        if (!e || !Number.isFinite(e.x)) continue;
                        if (e.type && MC.ITEMS && MC.ITEMS[e.type]) MC.setBlock(e.x, e.y, e.z, e.type);
                        else if (!e.type) MC.setBlock(e.x, e.y, e.z, null);
                    }
                    applyingRemote = false;
                }
            } catch (_) { applyingRemote = false; }
        });
        es.addEventListener('world', () => { MC.chat('🌍 服务器世界快照已更新：/online load 可载入最新快照（会覆盖当前世界）'); });
        // 服务器终端权限：默认 player；控制台 /op 后变成 op（不向其他玩家广播）
        es.addEventListener('role', (ev) => {
            try {
                const d = JSON.parse(ev.data);
                if (d && d.role) {
                    ONLINE.role = d.role; MC.state.serverRole = d.role;
                    if (MC.emit) MC.emit('online:role', { role: d.role });
                }
            } catch (_) {}
        });
        // 服务器控制台（Console 权限）可以强制某个玩家执行游戏内指令
        es.addEventListener('servercmd', (ev) => {
            try {
                const d = JSON.parse(ev.data);
                if (d && d.command && typeof MC.dispatchCommand === 'function') MC.dispatchCommand(d.command, { force: true });
            } catch (_) {}
        });
        es.addEventListener('kick', (ev) => {
            let reason = '';
            try { reason = JSON.parse(ev.data).reason || ''; } catch (_) {}
            MC.chat('⛔ 你已被服务器移出' + (reason ? '：' + reason : ''));
            try { if (typeof ONLINE.disconnect === 'function') ONLINE.disconnect(); } catch (_) {}
        });
        es.onerror = () => {
            ONLINE.connected = false; ONLINE.status = '重连中…'; setBadge();
        };
    }
    function resetConnection() {
        if (es) { try { es.close(); } catch (_) {} es = null; }
        ONLINE.connected = false; ONLINE.id = null; ONLINE.players.clear(); setBadge();
        for (const id of [...markers.keys()]) removeMarker(id);
    }
    async function join() {
        if (joined) return;
        joined = true;
        try {
            const data = await api('/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: myName, room: ONLINE.room, token: clientToken, skin: ONLINE.skin }) });
            if (!data || !data.ok) throw new Error('join failed');
            ONLINE.id = data.id; ONLINE.name = data.name; ONLINE.color = data.color; ONLINE.room = data.room || ONLINE.room;
            if (data.skin) ONLINE.skin = normalizeSkin(data.skin);
            ONLINE.role = data.role || 'player'; MC.state.serverRole = ONLINE.role;
            ONLINE.worldSeed = (data.worldSeed !== undefined && data.worldSeed !== null) ? (Number(data.worldSeed) >>> 0) : null;
            ONLINE.worldPreset = data.worldPreset ? String(data.worldPreset) : 'normal';
            myName = data.name; MC.state.playerName = data.name;
            try { localStorage.setItem('mc31_player_name', data.name); } catch (_) {}
            updateAllPlayers(data.players || []);
            connectSSE();
        } catch (e) {
            ONLINE.connected = false; ONLINE.status = '离线（未连接服务器）'; setBadge(); joined = false;
        }
    }
    function queueEdit(edit) { pendingEdits.push(edit); }
    MC.on('block:place', (e) => { if (applyingRemote || !ONLINE.connected) return; queueEdit({ x: e.x, y: e.y, z: e.z, type: e.type, dim: MC.getDimension() }); });
    MC.on('block:break', (e) => { if (applyingRemote || !ONLINE.connected) return; queueEdit({ x: e.x, y: e.y, z: e.z, type: null, dim: MC.getDimension() }); });
    MC.on('chat:message', (e) => { if (applyingRemote || !ONLINE.connected) return; const text = e && e.text; if (text) postAct('chat', { text }); });
    MC.on('dimension:change', () => { try { updateMarkers(); } catch (_) {} });
    MC.onTick(function(delta) {
        flushT += delta; posT += delta; reconnectT += delta; panelT += delta;
        if (panelT >= 0.5) { panelT = 0; renderPlayerPanel(); }
        if (!ONLINE.connected) {
            if (!joined && reconnectT > 8) { reconnectT = 0; join(); }
            return;
        }
        if (flushT >= 0.18 && pendingEdits.length) {
            flushT = 0;
            const batch = pendingEdits.splice(0, 200);
            postAct('edits', { edits: batch, dim: MC.getDimension() });
        }
        if (posT >= 0.45) {
            posT = 0;
            const p = MC.camera.position;
            postAct('pos', { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100, z: Math.round(p.z * 100) / 100, dim: MC.getDimension() });
        }
    });
    // 联机子指令（ext_commands 的 /online 会调用）
    ONLINE.command = function(args) {
        const sub = String((args && args[0]) || '').toLowerCase();
        if (!args || !args.length) { MC.chat(`🌐 联机：${ONLINE.status} · 房间 ${ONLINE.room} · 在线 ${ONLINE.count} 人`); MC.chat('子指令: say <消息> | name <名字> | who | skin <皮肤> | save | load | room <房间>'); return true; }
        if (sub === 'say') {
            const text = args.slice(1).join(' ');
            if (!text) { MC.chat('用法: /online say <消息>'); return true; }
            if (!ONLINE.connected) { MC.chat('⚠️ 未连接服务器'); return true; }
            MC.chat(`🌐 我: ${text}`); postAct('chat', { text }); return true;
        }
        if (sub === 'name') {
            const nn = args.slice(1).join(' ').trim().slice(0, 20);
            if (!nn) { MC.chat(`当前名字：${myName}`); return true; }
            myName = nn; MC.state.playerName = nn;
            try { localStorage.setItem('mc31_player_name', nn); } catch (_) {}
            MC.chat('✅ 名字已改为 ' + nn + '，正在重新连接…');
            resetConnection(); joined = false; join(); return true;
        }
        if (sub === 'who' || sub === 'list') {
            MC.chat(`🌐 房间 ${ONLINE.room}（${ONLINE.count} 人）: ` + ONLINE.names.join(', ')); return true;
        }
        if (sub === 'skin') {
            const sid = String(args[1] || '').trim().toLowerCase();
            if (!sid) { MC.chat('🎨 可选皮肤: ' + Object.keys(SKINS).map(id => id + '（' + skinInfo(id).name + '）').join('、')); return true; }
            if (!Object.prototype.hasOwnProperty.call(SKINS, sid)) { MC.chat('❌ 没有这个皮肤：' + sid); return true; }
            ONLINE.setSkin(sid, { silent: true });
            MC.chat('🎨 皮肤已切换为：' + skinInfo(sid).icon + ' ' + skinInfo(sid).name);
            return true;
        }
        if (sub === 'status') { MC.chat(`🌐 ${ONLINE.status} · 房间 ${ONLINE.room} · 在线 ${ONLINE.count}`); return true; }
        if (sub === 'room') {
            const r = args.slice(1).join(' ').trim();
            if (!r) { MC.chat('当前房间：' + ONLINE.room); return true; }
            ONLINE.room = r.slice(0, 40); try { localStorage.setItem('mc31_online_room', ONLINE.room); } catch (_) {}
            resetConnection(); joined = false; join(); return true;
        }
        if (sub === 'save') {
            if (!ONLINE.connected) { MC.chat('⚠️ 未连接服务器'); return true; }
            try {
                const data = MC.serializeSaveData();
                MC.chat('📤 正在上传世界快照…');
                fetch(apiUrl('/api/world?' + roomQs()), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ by: myName, world: data }) })
                    .then(r => r.json()).then(r => { if (r.ok) MC.chat('✅ 世界快照已上传到服务器'); else MC.chat('❌ 上传失败'); })
                    .catch(e => MC.chat('❌ 上传失败：' + e.message));
            } catch (e) { MC.chat('❌ 上传失败：' + e.message); }
            return true;
        }
        if (sub === 'load') {
            if (!ONLINE.connected) { MC.chat('⚠️ 未连接服务器'); return true; }
            fetch(apiUrl('/api/world?' + roomQs())).then(r => r.ok ? r.json() : null).then(r => {
                if (!r || !r.world) { MC.chat('❌ 服务器上还没有世界快照，先让房主 /online save'); return; }
                if (!window.confirm('载入服务器世界快照会覆盖当前世界，确定吗？')) return;
                try {
                    const ok = MC.deserializeSaveData(r.world);
                    if (ok) { MC.chat('✅ 已载入服务器世界快照'); MC.toast('🌍 已载入服务器世界快照', 'success'); }
                    else MC.chat('❌ 快照数据无效');
                } catch (e) { MC.chat('❌ 载入失败：' + e.message); }
            }).catch(e => MC.chat('❌ 载入失败：' + e.message));
            return true;
        }
        return false;
    };
    // 切换皮肤：立即广播到服务器（3D 标记、玩家位置面板、多人游戏面板同步）。
    ONLINE.setSkin = function(skin, opts) {
        const id = normalizeSkin(skin);
        ONLINE.skin = id;
        try { localStorage.setItem('mc31_player_skin', id); } catch (_) {}
        if (ONLINE.connected) postAct('skin', { skin: id });
        if (!opts || !opts.silent) {
            const info = skinInfo(id);
            if (MC.toast) MC.toast('🎨 已选择皮肤：' + info.icon + ' ' + info.name, 'success');
        }
        if (MC.emit) { try { MC.emit('online:skin', { skin: id }); } catch (_) {} }
        renderPlayerPanel();
        try { if (typeof MC.updateMainMenu === 'function') MC.updateMainMenu(); } catch (_) {}
        return id;
    };
    // 3.3：多人游戏面板使用的一键设置玩家名/房间/皮肤与断开（断开后不自动重连）
    ONLINE.setProfile = function(name, room, skin) {
        if (name) {
            myName = String(name).trim().slice(0, 20) || '玩家';
            MC.state.playerName = myName;
            try { localStorage.setItem('mc31_player_name', myName); } catch (_) {}
        }
        if (room) {
            ONLINE.room = String(room).replace(/[^\w\u4e00-\u9fa5-]/g, '').slice(0, 40) || 'main';
            try { localStorage.setItem('mc31_online_room', ONLINE.room); } catch (_) {}
        }
        if (skin) {
            const id = normalizeSkin(skin);
            ONLINE.skin = id;
            try { localStorage.setItem('mc31_player_skin', id); } catch (_) {}
        }
        resetConnection();
        joined = false;
        join();
    };
    // 选择联机服务器地址（用于本地打开的普通主程序连接本地/公网服务器）
    ONLINE.setServer = function(base) {
        const b = normalizeBase(base);
        if (!b) return false;
        MC._onlineServerBase = b;
        try { window.MC_SERVER_BASE = b; } catch (_) {}
        try { localStorage.setItem('mc31_online_server', b); } catch (_) {}
        ONLINE.base = b;
        ONLINE.status = '连接中…';
        resetConnection();
        joined = false;
        setBadge();
        join();
        return true;
    };
    ONLINE.disconnect = function() {
        resetConnection();
        joined = true; // 阻止自动重连；下次 setProfile 会重新置为 false 并 join
        ONLINE.status = '已断开';
        setBadge();
    };
    // 3.2：禁用联机插件时关闭 SSE、移除玩家标记与在线徽标，避免残留“幽灵玩家”
    try {
        if (MC.registerModCleanup) MC.registerModCleanup(() => {
            try { resetConnection(); } catch (_) {}
            try { if (badge && badge.parentNode) badge.parentNode.removeChild(badge); } catch (_) {}
            try { if (playerPanel && playerPanel.parentNode) playerPanel.parentNode.removeChild(playerPanel); } catch (_) {}
        });
    } catch (_) {}
    // 首次连接
    setTimeout(() => { join(); }, 1200);
    MC.emit('online:ready', {});
})();
