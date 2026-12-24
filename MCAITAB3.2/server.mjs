// All Rights Reserved
// Copyright (c) 2026 Green_LeavesS
// This file is part of 像素世界 3.2; see LICENSE for the full license text.

// 像素世界 3.2 本地/局域网服务器：静态页面 + 插件目录 + 在线玩家/聊天 + 世界快照
// 用法：node server.mjs   （默认 http://localhost:8080 ，可用环境变量 PORT 修改）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { format as formatLog } from 'node:util';

// ---------- 本机开发者工具用控制台日志缓存 ----------
// console 输出同时写入环形缓存；只有本机请求（带 X-MC-Console 头）能通过 HTTP 读取。
const CONSOLE_BOOT = crypto.randomUUID();
const CONSOLE_HISTORY_LIMIT = 800;
const consoleHistory = [];
let consoleSeq = 0;
const nativeConsole = { log: console.log.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };
function pushConsoleLine(level, text) {
    const msg = String(text === undefined || text === null ? '' : text).slice(0, 12000);
    const line = { id: ++consoleSeq, time: Date.now(), level: level || 'log', text: msg };
    consoleHistory.push(line);
    if (consoleHistory.length > CONSOLE_HISTORY_LIMIT) consoleHistory.splice(0, consoleHistory.length - CONSOLE_HISTORY_LIMIT);
    return line;
}
function recordConsoleCall(level, args) {
    let text;
    try { text = formatLog(...args); } catch (_) { text = args.map(a => String(a)).join(' '); }
    return pushConsoleLine(level, text);
}
for (const level of ['log', 'warn', 'error']) {
    const native = nativeConsole[level];
    console[level] = (...args) => { recordConsoleCall(level, args); native(...args); };
}

const ROOT = process.cwd();
const GAME_FILE = 'MCAITAB-3.2方块大更新.html';
const GAME_DEMO_FILE = 'MCAITAB-3.2普通模式Demo.html';
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = path.join(ROOT, 'server-data');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}
// 服务器权限：普通玩家默认没有开发者/作弊权限；只有服务器终端 /op <名字> 后才获得
const OPS_FILE = path.join(DATA_DIR, 'ops.json');
const opNames = new Set();
try {
    if (fs.existsSync(OPS_FILE)) {
        const arr = JSON.parse(fs.readFileSync(OPS_FILE, 'utf8'));
        if (Array.isArray(arr)) for (const n of arr) { const v = String(n || '').trim(); if (v) opNames.add(v); }
    }
} catch (_) {}
function saveOps() { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(OPS_FILE, JSON.stringify([...opNames], null, 2)); } catch (_) {} }
function isOpName(name) { return opNames.has(String(name || '').trim()); }
function roleForName(name) { return isOpName(name) ? 'op' : 'player'; }
function allPlayers() { const out = []; for (const room of rooms.values()) for (const p of room.players.values()) out.push(p); return out; }
function sendRoleToPlayer(p) { if (p && p.res) sendSSE(p.res, 'role', { role: roleForName(p.name) }); }
function updateAllRoles() { for (const room of rooms.values()) for (const p of room.players.values()) sendRoleToPlayer(p); }
const MIME = {
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.zip': 'application/zip'
};
const COLORS = [0xff6b6b, 0x4dabf7, 0x51cf66, 0xffd43b, 0xda77f2, 0xff922b, 0x20c997, 0xf06595];

// 房间：每个房间有玩家表与最新世界快照
const rooms = new Map();
// 同一个房间名始终对应同一个默认世界种子（没有世界快照时，客户端据此生成同一张基础地形）。
function roomSeed(name) {
    let h = 2166136261 >>> 0;
    for (const ch of String(name || 'main')) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
    return (h >>> 0) || 1;
}
function getRoom(name) {
    name = String(name || 'main').replace(/[^\w\u4e00-\u9fa5-]/g, '').slice(0, 40) || 'main';
    if (!rooms.has(name)) rooms.set(name, { name, players: new Map(), world: null, updatedAt: 0, seed: roomSeed(name), preset: 'normal' });
    return rooms.get(name);
}
function sanitizeSkin(skin) {
    const s = String(skin || '').trim().toLowerCase();
    return /^[a-z0-9_-]{1,24}$/.test(s) ? s : 'steve';
}
function publicPlayer(p) { return { id: p.id, name: p.name, color: p.color, skin: p.skin || 'steve', x: p.x || 0, y: p.y || 0, z: p.z || 0, dim: p.dim || 'overworld' }; }
function roomPlayerList(room) { return [...room.players.values()].map(publicPlayer); }
function sendSSE(res, event, data) {
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (_) {}
}
function broadcast(room, event, data, exceptId) {
    for (const p of room.players.values()) {
        if (exceptId && p.id === exceptId) continue;
        if (p.res) sendSSE(p.res, event, data);
    }
}
function broadcastPlayers(room) { broadcast(room, 'players', { players: roomPlayerList(room) }); }
function json(res, status, obj) {
    const s = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(s), 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end(s);
}
function jsonLocal(res, status, obj) {
    const s = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(s), 'Cache-Control': 'no-store' });
    res.end(s);
}
function normalizeAddress(addr) { return String(addr || '').replace(/^::ffff:/, ''); }
function isConsoleRequestLocal(req) {
    if (String(req.headers['x-mc-console'] || '') !== '1') return false;
    const remote = normalizeAddress(req.socket && req.socket.remoteAddress);
    const local = normalizeAddress(req.socket && req.socket.localAddress);
    return remote === '127.0.0.1' || remote === '::1' || (!!remote && remote === local);
}
function readBody(req, limit = 4 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = []; let size = 0;
        req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('body too large')); try { req.destroy(); } catch (_) {} return; } chunks.push(c); });
        req.on('end', () => { try { const s = Buffer.concat(chunks).toString('utf8'); resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
        req.on('error', reject);
    });
}
function safeRoomFile(name) { return path.join(DATA_DIR, 'world-' + String(name).replace(/[^\w\u4e00-\u9fa5-]/g, '_') + '.json'); }
function broadcastChat(roomName, player, text) {
    const room = getRoom(roomName);
    const msg = { from: player.id, name: player.name, color: player.color, text: String(text).slice(0, 300), time: Date.now() };
    broadcast(room, 'chat', msg);
    return msg;
}

const server = http.createServer(async (req, res) => {
    try {
        const u = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
        const pathname = decodeURIComponent(u.pathname);
        if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }); res.end(); return; }

        // ---------- API ----------
        // 本机开发者工具控制台：日志读取与命令发送。只对本机请求开放，不向玩家暴露。
        if (pathname === '/api/console/logs' && req.method === 'GET') {
            if (!isConsoleRequestLocal(req)) return jsonLocal(res, 403, { ok: false, error: '服务器控制台只对本机开发者工具开放' });
            const after = Math.max(0, Math.floor(Number(u.searchParams.get('after')) || 0));
            const limit = Math.max(1, Math.min(500, Math.floor(Number(u.searchParams.get('limit')) || 300)));
            let lines = consoleHistory.filter(l => l.id > after);
            if (after === 0 && lines.length > limit) lines = lines.slice(-limit);
            else lines = lines.slice(0, limit);
            const next = lines.length ? lines[lines.length - 1].id : after;
            return jsonLocal(res, 200, { ok: true, boot: CONSOLE_BOOT, lines, next, lastId: consoleSeq, firstId: consoleHistory.length ? consoleHistory[0].id : 0 });
        }
        if (pathname === '/api/console/exec' && req.method === 'POST') {
            if (!isConsoleRequestLocal(req)) return jsonLocal(res, 403, { ok: false, error: '服务器控制台只对本机开发者工具开放' });
            const body = await readBody(req);
            const command = String(body && body.command || '').trim();
            if (!command) return jsonLocal(res, 400, { ok: false, error: '控制台命令不能为空' });
            if (command.length > 4000) return jsonLocal(res, 400, { ok: false, error: '控制台命令过长（上限 4000 字）' });
            const before = consoleSeq;
            try {
                console.log('[网页控制台] ' + command);
                handleServerCommand(command);
                const lines = consoleHistory.filter(l => l.id > before);
                return jsonLocal(res, 200, { ok: true, command, lines, next: lines.length ? lines[lines.length - 1].id : before, lastId: consoleSeq });
            } catch (e) {
                console.error('[网页控制台] 指令出错:', e && e.message || e);
                const lines = consoleHistory.filter(l => l.id > before);
                return jsonLocal(res, 200, { ok: false, error: String(e && e.message || e), command, lines, next: lines.length ? lines[lines.length - 1].id : before, lastId: consoleSeq });
            }
        }
        if (pathname === '/api/status' && req.method === 'GET') {
            return json(res, 200, { ok: true, name: '像素世界 3.2', version: 1, console: true, players: [...rooms.values()].reduce((n, r) => n + r.players.size, 0), rooms: [...rooms.keys()], mods: fs.existsSync(path.join(ROOT, 'mods')) ? fs.readdirSync(path.join(ROOT, 'mods')).filter(f => f.endsWith('.js')) : [] });
        }
        if (pathname === '/api/join' && req.method === 'POST') {
            const body = await readBody(req);
            const room = getRoom(body.room || u.searchParams.get('room') || 'main');
            const wantedName = String(body.name || '玩家').trim().slice(0, 20) || '玩家';
            const wantedSkin = (body.skin !== undefined && body.skin !== null && String(body.skin).trim() !== '') ? sanitizeSkin(body.skin) : '';
            const token = String(body.token || '').slice(0, 128);
            let existing = null;
            if (token) { for (const p of room.players.values()) if (p.token === token) { existing = p; break; } }
            let id, player;
            if (existing) {
                // 同一页面重连（切换服务器/断线重连）：沿用原 id 和名字，不因旧连接尚未清理而变成 Name#2
                id = existing.id;
                if (existing.res) { try { existing.res.end(); } catch (_) {} existing.res = null; }
                const names = new Set([...room.players.values()].filter(p => p.id !== id).map(p => p.name));
                let name = wantedName;
                if (names.has(name)) { let i = 2; while (names.has(name + '#' + i)) i++; name = name + '#' + i; }
                existing.name = name;
                existing.skin = wantedSkin || existing.skin || 'steve';
                existing.role = roleForName(name);
                existing.lastSeen = Date.now();
                player = existing;
            } else {
                let name = wantedName;
                // 重名加后缀
                const names = new Set([...room.players.values()].map(p => p.name));
                if (names.has(name)) { let i = 2; while (names.has(name + '#' + i)) i++; name = name + '#' + i; }
                id = crypto.randomUUID();
                player = { id, name, color: COLORS[room.players.size % COLORS.length], skin: wantedSkin || 'steve', room: room.name, role: roleForName(name), x: 0, y: 20, z: 0, dim: 'overworld', lastSeen: Date.now(), res: null, token };
                room.players.set(id, player);
            }
            broadcastPlayers(room);
            return json(res, 200, { ok: true, id, name: player.name, color: player.color, skin: player.skin || 'steve', room: room.name, role: player.role, players: roomPlayerList(room), worldSeed: room.seed, worldPreset: room.preset || 'normal' });
        }
        if (pathname === '/api/events' && req.method === 'GET') {
            const playerId = u.searchParams.get('playerId');
            const roomName = u.searchParams.get('room') || 'main';
            const room = getRoom(roomName);
            const player = room.players.get(playerId);
            if (!player) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('player not found'); return; }
            res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*' });
            res.write('retry: 3000\n\n');
            player.res = res; player.lastSeen = Date.now();
            sendSSE(res, 'hello', { you: publicPlayer(player), room: room.name, players: roomPlayerList(room), role: roleForName(player.name) });
            broadcastPlayers(room);
            const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) {} }, 20000);
            req.on('close', () => {
                clearInterval(hb);
                if (player.res === res) player.res = null;
                // 断线 15 秒内保留玩家，允许重连/重连后清除
                setTimeout(() => {
                    if (!player.res) { room.players.delete(playerId); broadcastPlayers(room); }
                }, 15000);
            });
            return;
        }
        if (pathname === '/api/act' && req.method === 'POST') {
            const body = await readBody(req);
            const room = getRoom(body.room || 'main');
            const player = room.players.get(body.playerId);
            if (!player) return json(res, 404, { ok: false, error: 'player not found' });
            player.lastSeen = Date.now();
            const action = String(body.action || '');
            if (action === 'pos') {
                if (body.data && Number.isFinite(body.data.x)) { player.x = body.data.x; player.y = body.data.y; player.z = body.data.z; player.dim = body.data.dim || 'overworld'; }
                broadcast(room, 'pos', { id: player.id, name: player.name, color: player.color, skin: player.skin || 'steve', ...body.data }, player.id);
                return json(res, 200, { ok: true });
            }
            if (action === 'skin') {
                player.skin = sanitizeSkin(body.data && body.data.skin);
                broadcastPlayers(room);
                return json(res, 200, { ok: true, skin: player.skin });
            }
            if (action === 'chat') {
                const msg = broadcastChat(room.name, player, body.data && body.data.text || '');
                return json(res, 200, { ok: true, message: msg });
            }
            // 其余动作（edit 等）直接广播
            broadcast(room, 'act', { from: player.id, name: player.name, color: player.color, action, data: body.data }, player.id);
            return json(res, 200, { ok: true });
        }
        if (pathname === '/api/players' && req.method === 'GET') {
            const room = getRoom(u.searchParams.get('room') || 'main');
            return json(res, 200, { ok: true, room: room.name, players: roomPlayerList(room) });
        }
        if (pathname === '/api/world' && (req.method === 'GET' || req.method === 'POST')) {
            const room = getRoom(u.searchParams.get('room') || 'main');
            if (req.method === 'GET') {
                if (!room.world) { try { if (fs.existsSync(safeRoomFile(room.name))) room.world = JSON.parse(fs.readFileSync(safeRoomFile(room.name), 'utf8')); } catch (_) {} }
                if (!room.world) return json(res, 404, { ok: false, error: 'no world snapshot' });
                if (room.world.worldSeed !== undefined && Number.isFinite(Number(room.world.worldSeed))) room.seed = Number(room.world.worldSeed) >>> 0;
                if (room.world.worldPreset) room.preset = String(room.world.worldPreset);
                return json(res, 200, { ok: true, room: room.name, updatedAt: room.updatedAt, world: room.world, worldSeed: room.seed, worldPreset: room.preset });
            }
            const body = await readBody(req, 80 * 1024 * 1024);
            room.world = body.world || body;
            if (room.world && room.world.worldSeed !== undefined && Number.isFinite(Number(room.world.worldSeed))) room.seed = Number(room.world.worldSeed) >>> 0;
            if (room.world && room.world.worldPreset) room.preset = String(room.world.worldPreset);
            room.updatedAt = Date.now();
            try { fs.writeFileSync(safeRoomFile(room.name), JSON.stringify(room.world)); } catch (e) { console.warn('保存世界快照失败', e.message); }
            if (!body.auto) broadcast(room, 'world', { updatedAt: room.updatedAt, by: body.by || null });
            return json(res, 200, { ok: true, updatedAt: room.updatedAt, worldSeed: room.seed, worldPreset: room.preset });
        }

        // ---------- 静态文件 ----------
        let filePath;
        if (pathname === '/' || pathname === '/index.html' || pathname === '/play') filePath = path.join(ROOT, GAME_FILE);
        else if (pathname === '/demo' || pathname === '/demo.html') filePath = path.join(ROOT, GAME_DEMO_FILE);
        else {
            const rel = path.normalize(pathname).replace(/^([/\\])+/, '');
            if (rel.startsWith('..')) { res.writeHead(403); res.end('forbidden'); return; }
            filePath = path.join(ROOT, rel);
            if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
        }
        fs.stat(filePath, (err, st) => {
            if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('404 Not Found'); return; }
            const ext = path.extname(filePath).toLowerCase();
            const type = MIME[ext] || 'application/octet-stream';
            res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
            fs.createReadStream(filePath).pipe(res);
        });
    } catch (e) {
        console.error('request error', e);
        try { if (!res.headersSent) json(res, 500, { ok: false, error: e.message }); else res.end(); } catch (_) {}
    }
});
server.listen(PORT, () => {
    console.log('==============================================');
    console.log('  像素世界 3.2 服务器已启动');
    console.log(`  本地地址: http://localhost:${PORT}/`);
    console.log(`  局域网:   http://<本机IP>:${PORT}/`);
    console.log('  插件目录: /mods/*.js  /rules/*.json');
    console.log('  在线接口: /api/join /api/events /api/act /api/world');
    console.log('  服务器控制台: /help 查看控制台指令（终端或本机开发者工具 → 服务器控制台）');
    console.log('  控制台接口: /api/console/logs /api/console/exec（仅本机工具，玩家不可见）');
    console.log('==============================================');
});

// ============================================================
// 服务器控制台（Console 权限：高于普通玩家/作弊模式）
//  - 仅在本机终端可用，不通过 HTTP/SSE 发送给玩家
//  - /op <玩家名> 是唯一授予开发者身份的方式；默认所有玩家都是 player
// ============================================================
let devtoolOnline = false;
async function probeDevtool() {
    let seen = false;
    try {
        const ctl = new AbortController();
        const timer = setTimeout(() => { try { ctl.abort(); } catch (_) {} }, 800);
        try {
            const r = await fetch('http://127.0.0.1:8790/api/ping', { signal: ctl.signal });
            if (r.ok) { const j = await r.json(); seen = !!(j && j.ok); }
        } finally { clearTimeout(timer); }
    } catch (_) {}
    if (seen !== devtoolOnline) {
        devtoolOnline = seen;
        // 只打印在服务器终端，不广播给玩家 / 不写入玩家聊天
        console.log(seen ? '🛠 开发者工具：已检测到本机独立工具（127.0.0.1:8790，仅控制台可见）' : '🛠 开发者工具：本机工具已断开');
    }
}
function parseConsoleTarget(rest) {
    if (rest.startsWith('"')) { const i = rest.indexOf('"', 1); if (i > 1) return [rest.slice(1, i), rest.slice(i + 1).trim()]; }
    const names = [...new Set(allPlayers().map(p => p.name))].sort((a, b) => b.length - a.length);
    for (const n of names) {
        if (rest === n || rest.startsWith(n + ' ')) return [n, rest.slice(n.length).trim()];
    }
    const i = rest.indexOf(' ');
    if (i < 0) return [rest, ''];
    return [rest.slice(0, i), rest.slice(i + 1).trim()];
}
function handleServerCommand(raw) {
    let line = String(raw || '').trim();
    if (!line) return;
    if (line.startsWith('/')) line = line.slice(1);
    const sp = line.indexOf(' ');
    const cmd = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
    const rest = sp < 0 ? '' : line.slice(sp + 1).trim();
    const log = (msg) => console.log('[控制台] ' + msg);
    const usage = (msg) => console.log('[控制台] 用法: ' + msg);
    switch (cmd) {
        case 'help':
            console.log('--- 服务器控制台指令（仅本机终端） ---');
            console.log('/op <玩家名>       授予开发者权限（玩家默认 player）');
            console.log('/deop <玩家名>     取消开发者权限');
            console.log('/ops               查看开发者名单');
            console.log('/list | /players   查看在线玩家与身份');
            console.log('/rooms             查看所有房间');
            console.log('/kick <玩家名>     把玩家移出服务器');
            console.log('/say <文字>        以服务器身份向所有房间发消息');
            console.log('/run <玩家名|@all> <游戏指令>  强制指定玩家执行一条游戏内指令（高于作弊权限）');
            console.log('/devtool           查看本机独立开发者工具检测状态（仅控制台）');
            console.log('/stop              关闭服务器');
            break;
        case 'op': {
            if (!rest) { usage('/op <玩家名>'); break; }
            opNames.add(rest); saveOps(); updateAllRoles();
            log('✅ 已授予开发者权限: ' + rest);
            const hits = findPlayersByName(rest);
            log(hits.length ? '当前在线 ' + hits.length + ' 名同名玩家，已发送身份更新。' : '该玩家当前不在线；下次连接时自动获得 op 身份。');
            break;
        }
        case 'deop': {
            if (!rest) { usage('/deop <玩家名>'); break; }
            opNames.delete(rest); saveOps(); updateAllRoles();
            log('已移除开发者权限: ' + rest);
            break;
        }
        case 'ops':
            log(opNames.size ? '开发者名单: ' + [...opNames].join(', ') : '开发者名单为空。');
            break;
        case 'list': case 'players': {
            const players = allPlayers();
            if (!players.length) { log('当前没有在线玩家。'); break; }
            for (const p of players) log(`👤 ${p.name} · 房间 ${p.room || 'main'} · ${roleForName(p.name)} · ${p.id}`);
            break;
        }
        case 'rooms': {
            if (!rooms.size) { log('当前没有房间。'); break; }
            for (const r of rooms.values()) log(`🏠 ${r.name} · ${r.players.size} 人 · 世界快照 ${r.world ? '有' : '无'}`);
            break;
        }
        case 'kick': {
            if (!rest) { usage('/kick <玩家名>'); break; }
            const targets = findPlayersByName(rest);
            if (!targets.length) { log('没有找到玩家: ' + rest); break; }
            for (const p of targets) {
                const room = getRoom(p.room || 'main');
                if (p.res) {
                    sendSSE(p.res, 'kick', { reason: '服务器控制台移出' });
                    setTimeout(() => { try { p.res.end(); } catch (_) {} }, 100);
                }
                room.players.delete(p.id);
                broadcastPlayers(room);
            }
            log('已请出 ' + targets.map(p => p.name).join(', '));
            break;
        }
        case 'say': {
            if (!rest) { usage('/say <文字>'); break; }
            for (const room of rooms.values()) broadcast(room, 'chat', { from: 'server', name: '服务器', color: 0xffcc33, text: rest, time: Date.now() });
            log('已向所有房间发送服务器消息。');
            break;
        }
        case 'run': {
            const [target, cmdline] = parseConsoleTarget(rest);
            if (!target || !cmdline) { usage('/run <玩家名|@all> <游戏内指令>'); break; }
            const targets = (target === '@all' || target === '*') ? allPlayers() : findPlayersByName(target);
            if (!targets.length) { log('没有找到目标玩家: ' + target); break; }
            const command = cmdline.startsWith('/') ? cmdline : '/' + cmdline;
            let sent = 0;
            for (const p of targets) { if (p.res) { sendSSE(p.res, 'servercmd', { command, by: 'console' }); sent++; } }
            log(sent ? `已向 ${sent} 名玩家发送服务端指令: ${command}` : '目标玩家尚未建立 SSE 连接，无法发送。');
            break;
        }
        case 'devtool':
            log('本机独立开发者工具：' + (devtoolOnline ? '已检测到（127.0.0.1:8790）' : '未检测到'));
            break;
        case 'stop': {
            log('正在关闭服务器...');
            for (const room of rooms.values()) broadcast(room, 'chat', { from: 'server', name: '服务器', color: 0xffcc33, text: '服务器即将关闭', time: Date.now() });
            try { server.close(); } catch (_) {}
            setTimeout(() => { try { process.exit(0); } catch (_) {} }, 300);
            break;
        }
        default:
            log('未知控制台指令: ' + cmd + '（输入 /help 查看帮助）');
    }
}
function findPlayersByName(name) { return allPlayers().filter(p => p.name === name || p.id === name); }

const consoleRl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
if (process.stdin.isTTY) { consoleRl.setPrompt('MC> '); consoleRl.prompt(); }
consoleRl.on('line', (line) => {
    if (String(line || '').trim()) pushConsoleLine('input', '> ' + String(line).trim());
    try { handleServerCommand(line); } catch (e) { console.error('[控制台] 指令出错:', e && e.message || e); }
    if (process.stdin.isTTY) consoleRl.prompt();
});
probeDevtool();
setInterval(probeDevtool, 10000);
