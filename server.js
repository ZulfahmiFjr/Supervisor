const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const WebSocket = require("ws");
const zlib = require("zlib");

const WEB_PORT = Number(process.env.ATLAS_WEB_PORT || 8080);
const WS_PORT = Number(process.env.ATLAS_WS_PORT || 27095);
const ATLAS_HOST = (process.env.ATLAS_HOST || "").trim();
const ATLAS_BIND_HOST = process.env.ATLAS_BIND_HOST || "0.0.0.0";
const PUBLIC_WS_URL = (process.env.ATLAS_WS_URL || "").trim();
const SERVER_TOKEN = (process.env.ATLAS_SERVER_TOKEN || "").trim();
const VIEWER_TOKEN = (process.env.ATLAS_VIEWER_TOKEN || "").trim();
const ADMIN_TOKEN = (process.env.ATLAS_ADMIN_TOKEN || "").trim();
const CACHE_DIR = path.resolve(process.env.ATLAS_CACHE_DIR || path.join(__dirname, "cache", "map"));
const DIST_DIR = path.resolve(__dirname, "dist");
const MAX_LOG_HISTORY = Math.max(10, Number(process.env.ATLAS_LOG_HISTORY || 120));
const MAX_WS_PAYLOAD = 8 * 1024 * 1024;
const AUTOSAVE_MS = Math.max(5000, Number(process.env.ATLAS_AUTOSAVE_MS || (5 * 60 * 1000)));
const MIME_TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".webp": "image/webp" };

let serverClient = null;
let serverName = "";
let lastServerInfo = null;
let isSaving = false;
const viewers = new Map();
const worldManagers = new Map();
const dirtyWorlds = new Set();
const players = new Map();
const logHistory = [];

function tokensEqual(a, b){
    if(typeof a !== "string" || typeof b !== "string") return false;
    const ba = Buffer.from(a, "utf8");
    const bb = Buffer.from(b, "utf8");
    if(ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

function sanitizeWorldFile(worldName){
    const safe = String(worldName || "world").replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "_").slice(0, 80);
    return safe || "world";
}

function resolveStaticPath(urlPath){
    let decoded = "/";
    try{
        decoded = decodeURIComponent(urlPath);
    }catch(_){
        return null;
    }
    const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    const resolved = path.resolve(DIST_DIR, rel);
    if(resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) return null;
    return resolved;
}

function getWorldStorage(worldName){
    const name = String(worldName || "world").trim() || "world";
    if(!worldManagers.has(name)){
        console.log(`[System] Creating new storage for world: ${name}`);
        worldManagers.set(name, new Map());
        broadcastWorlds();
    }
    return worldManagers.get(name);
}

function getWorldNames(){
    return Array.from(worldManagers.keys()).sort();
}

function getTotalChunks(){
    let total = 0;
    for(const map of worldManagers.values()) total += map.size;
    return total;
}

function pushLogHistory(entry){
    logHistory.push(entry);
    if(logHistory.length > MAX_LOG_HISTORY) logHistory.shift();
}

function sendJson(ws, packet){
    if(ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(packet));
}

function buildInfoPayload(){
    const base = (lastServerInfo && typeof lastServerInfo === "object") ? lastServerInfo : {};
    return { ...base, serverName: serverName || base.serverName || "", serverConnected: Boolean(serverClient), viewers: viewers.size, playersOnline: players.size, worlds: getWorldNames(), cachedChunks: getTotalChunks(), timestamp: Date.now() };
}

function broadcastToViewers(packet, filterFn){
    const msg = JSON.stringify(packet);
    for(const [client, meta] of viewers.entries()){
        if(client.readyState !== WebSocket.OPEN || !meta.authed) continue;
        if(filterFn && !filterFn(meta)) continue;
        client.send(msg);
    }
}

function broadcastWorlds(){
    const worlds = getWorldNames();
    broadcastToViewers({ type: "worlds", body: { worlds, defaultWorld: worlds[0] || "world" } });
}

function loadData(){
    if(!fs.existsSync(CACHE_DIR)) return;
    console.log("[System] Loading cached map data from disk...");
    try{
        const binFiles = fs.readdirSync(CACHE_DIR).filter((f) => f.endsWith(".bin"));
        if(binFiles.length === 0) return;
        console.log(`[System] Found ${binFiles.length} map files.`);
        for(const file of binFiles){
            const fallbackName = path.basename(file, ".bin");
            const fullPath = path.join(CACHE_DIR, file);
            try{
                const compressed = fs.readFileSync(fullPath);
                const parsed = JSON.parse(zlib.gunzipSync(compressed).toString("utf8"));
                const worldName = (!Array.isArray(parsed) && typeof parsed?.world === "string" && parsed.world.trim()) ? parsed.world.trim() : fallbackName;
                const entries = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.chunks) ? parsed.chunks : []);
                const storage = getWorldStorage(worldName);
                for(const entry of entries){
                    const chunk = entry && entry.chunk ? entry.chunk : entry;
                    if(chunk && chunk.x !== undefined && chunk.z !== undefined){
                        if(!chunk.world) chunk.world = worldName;
                        storage.set(`${chunk.x}:${chunk.z}`, chunk);
                    }
                }
                console.log(`[System] [${worldName}] Loaded ${storage.size} chunks`);
            }catch(err){
                console.error(`[System] Failed to load ${file}:`, err.message);
            }
        }
    }catch(e){
        console.error("[System] Error scanning cache:", e.message);
    }
}

async function saveDataAsync(){
    if(isSaving || dirtyWorlds.size === 0) return;
    isSaving = true;
    try{
        await fs.promises.mkdir(CACHE_DIR, { recursive: true });
        const targets = Array.from(dirtyWorlds);
        dirtyWorlds.clear();
        for(const worldName of targets){
            const chunkMap = worldManagers.get(worldName);
            if(!chunkMap || chunkMap.size === 0) continue;
            const fileName = `${sanitizeWorldFile(worldName)}.bin`;
            const fullPath = path.resolve(CACHE_DIR, fileName);
            if(!fullPath.startsWith(CACHE_DIR + path.sep)) continue;
            const tmpPath = `${fullPath}.tmp`;
            try{
                const jsonString = JSON.stringify({ version: 2, world: worldName, chunks: Array.from(chunkMap.values()) });
                const compressed = await new Promise((resolve, reject) => zlib.gzip(jsonString, { level: 6 }, (err, buf) => err ? reject(err) : resolve(buf)));
                await fs.promises.writeFile(tmpPath, compressed);
                await fs.promises.rename(tmpPath, fullPath);
                console.log(`[System] Saved ${fileName} (${chunkMap.size} chunks)`);
            }catch(e){
                dirtyWorlds.add(worldName);
                console.error(`[System] Failed to save ${worldName}:`, e.message);
            }
        }
    }finally{
        isSaving = false;
    }
}

function saveDataSync(){
    if(dirtyWorlds.size === 0) return;
    try{
        fs.mkdirSync(CACHE_DIR, { recursive: true });
    }catch(_){
        return;
    }
    for(const worldName of Array.from(dirtyWorlds)){
        const chunkMap = worldManagers.get(worldName);
        if(!chunkMap || chunkMap.size === 0) continue;
        const fileName = `${sanitizeWorldFile(worldName)}.bin`;
        const fullPath = path.resolve(CACHE_DIR, fileName);
        if(!fullPath.startsWith(CACHE_DIR + path.sep)) continue;
        const tmpPath = `${fullPath}.tmp`;
        try{
            const jsonString = JSON.stringify({ version: 2, world: worldName, chunks: Array.from(chunkMap.values()) });
            const compressed = zlib.gzipSync(jsonString, { level: 6 });
            fs.writeFileSync(tmpPath, compressed);
            fs.renameSync(tmpPath, fullPath);
            dirtyWorlds.delete(worldName);
            console.log(`[System] Saved ${fileName} (${chunkMap.size} chunks)`);
        }catch(e){
            console.error(`[System] Failed to save ${worldName}:`, e.message);
        }
    }
}

function syncWorldToViewer(ws, worldName){
    const meta = viewers.get(ws);
    if(!meta) return;
    meta.syncSeq = (meta.syncSeq || 0) + 1;
    const seq = meta.syncSeq;
    const targetWorld = worldName || getWorldNames()[0] || "world";
    meta.world = targetWorld;
    const chunkMap = worldManagers.get(targetWorld);
    const allChunks = chunkMap ? Array.from(chunkMap.values()) : [];
    sendJson(ws, { type: "world.active", body: { world: targetWorld, totalChunks: allChunks.length } });
    if(allChunks.length === 0) return;
    console.log(`[Sync] Sending ${allChunks.length} chunks (${targetWorld}) to viewer...`);
    const BATCH_SIZE = 50;
    let index = 0;
    function sendNextBatch(){
        if(ws.readyState !== WebSocket.OPEN) return;
        const current = viewers.get(ws);
        if(!current || current.syncSeq !== seq) return;
        if(index >= allChunks.length) return;
        const batch = allChunks.slice(index, index + BATCH_SIZE);
        ws.send(JSON.stringify({ type: "sector", body: { world: targetWorld, chunks: batch } }));
        index += BATCH_SIZE;
        setImmediate(sendNextBatch);
    }
    sendNextBatch();
}

function syncPlayersToViewer(ws){
    if(players.size === 0) return;
    console.log(`[Sync] Sending ${players.size} players to viewer...`);
    for(const pData of players.values()){
        sendJson(ws, { type: "player.join", body: pData });
        if(pData.pixelArray) sendJson(ws, { type: "player.face", body: { eid: pData.eid, pixelArray: pData.pixelArray } });
    }
}

function handleServerLogin(ws, body){
    if(SERVER_TOKEN && !tokensEqual(body?.token || "", SERVER_TOKEN)){
        console.warn("[Auth] Rejected server login: invalid token");
        sendJson(ws, { type: "login.server", body: { status: false, message: "Invalid server token" } });
        ws.close(1008, "Invalid server token");
        return;
    }
    if(serverClient && serverClient !== ws){
        try{ serverClient.close(1000, "Replaced by new server session"); }catch(_){}
    }
    viewers.delete(ws);
    serverClient = ws;
    serverName = String(body?.name || "Altay Server");
    players.clear();
    console.log(`[Auth] Server connected: ${serverName}`);
    sendJson(ws, { type: "login.server", body: { status: true, message: "Connected to Supervisor", req_sync: true } });
    broadcastToViewers({ type: "server.status", body: { connected: true, name: serverName } });
    broadcastToViewers({ type: "info", body: buildInfoPayload() });
}

function handleViewerLogin(ws, body){
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const isAdmin = ADMIN_TOKEN ? tokensEqual(token, ADMIN_TOKEN) : true;
    const isAllowedViewer = !VIEWER_TOKEN || isAdmin || tokensEqual(token, VIEWER_TOKEN);
    if(!isAllowedViewer){
        console.warn("[Auth] Rejected viewer login: invalid token");
        sendJson(ws, { type: "login.viewer", body: { status: false, reason: token ? "Invalid access token" : "Authentication token required", authRequired: true, viewerAuthRequired: Boolean(VIEWER_TOKEN), adminAuthRequired: Boolean(ADMIN_TOKEN) } });
        return;
    }
    const worlds = getWorldNames();
    const requestedWorld = (typeof body?.world === "string" && worldManagers.has(body.world)) ? body.world : (worlds[0] || "world");
    const role = isAdmin ? "admin" : "viewer";
    viewers.set(ws, { authed: true, role, world: requestedWorld, name: String(body?.name || "Viewer"), syncSeq: 0 });
    console.log(`[Auth] Viewer connected (role=${role}, world=${requestedWorld})`);
    sendJson(ws, { type: "login.viewer", body: { status: true, role, adminAuthRequired: Boolean(ADMIN_TOKEN), viewerAuthRequired: Boolean(VIEWER_TOKEN), serverConnected: Boolean(serverClient), serverName, worlds, activeWorld: requestedWorld } });
    sendJson(ws, { type: "info", body: buildInfoPayload() });
    if(logHistory.length > 0) sendJson(ws, { type: "log.history", body: { entries: logHistory } });
    syncWorldToViewer(ws, requestedWorld);
    syncPlayersToViewer(ws);
    broadcastToViewers({ type: "info", body: buildInfoPayload() });
}

function handleServerPacket(packet){
    const { type, body } = packet;
    if(type === "info"){
        lastServerInfo = body || null;
        broadcastToViewers({ type: "info", body: buildInfoPayload() });
        return;
    }
    if(type === "log" && body?.message !== undefined){
        console.log(`[PMMP-Log] ${body.message}`);
        pushLogHistory({ type: "log", message: String(body.message), level: body.level || "info", time: Date.now() });
        broadcastToViewers(packet);
        return;
    }
    if(type === "message" && body?.message !== undefined){
        pushLogHistory({ type: "message", message: String(body.message), time: Date.now() });
        broadcastToViewers(packet);
        return;
    }
    if(type === "player.message" && body?.message !== undefined){
        const p = players.get(body.eid);
        pushLogHistory({ type: "player.message", eid: body.eid, name: p?.name || body.name || "Unknown", message: String(body.message), time: Date.now() });
        broadcastToViewers(packet);
        return;
    }
    if(type === "chunk" && body?.chunk){
        const wName = String(body.chunk.world || "world").trim() || "world";
        body.chunk.world = wName;
        const storage = getWorldStorage(wName);
        storage.set(`${body.chunk.x}:${body.chunk.z}`, body.chunk);
        dirtyWorlds.add(wName);
        broadcastToViewers(packet, (meta) => meta.world === wName);
        return;
    }
    if(type === "sector" && Array.isArray(body?.chunks)){
        const grouped = new Map();
        for(const chunk of body.chunks){
            if(!chunk || chunk.x === undefined || chunk.z === undefined) continue;
            const wName = String(chunk.world || body.world || "world").trim() || "world";
            chunk.world = wName;
            const storage = getWorldStorage(wName);
            storage.set(`${chunk.x}:${chunk.z}`, chunk);
            dirtyWorlds.add(wName);
            if(!grouped.has(wName)) grouped.set(wName, []);
            grouped.get(wName).push(chunk);
        }
        for(const [wName, list] of grouped.entries()){
            broadcastToViewers({ type: "sector", body: { world: wName, chunks: list, entities: body.entities } }, (meta) => meta.world === wName);
        }
        return;
    }
    if(type === "player.join" && body?.eid !== undefined){
        players.set(body.eid, { ...body });
        pushLogHistory({ type: "system", level: "success", message: `Player ${body.name || "Unknown"} joined the game.`, time: Date.now() });
        broadcastToViewers(packet);
        broadcastToViewers({ type: "info", body: buildInfoPayload() });
        return;
    }
    if(type === "player.leave" && body?.eid !== undefined){
        const old = players.get(body.eid);
        players.delete(body.eid);
        pushLogHistory({ type: "system", level: "error", message: `Player ${body.name || old?.name || "Unknown"} left the game.`, time: Date.now() });
        broadcastToViewers(packet);
        broadcastToViewers({ type: "info", body: buildInfoPayload() });
        return;
    }
    if(type === "entity.position" && body?.eid !== undefined && players.has(body.eid)){
        const p = players.get(body.eid);
        p.position = body.position;
        if(body.world) p.world = body.world;
        players.set(body.eid, p);
    }else if(type === "player.face" && body?.eid !== undefined && players.has(body.eid)){
        const p = players.get(body.eid);
        p.pixelArray = body.pixelArray;
        players.set(body.eid, p);
    }
    broadcastToViewers(packet);
}

function handleViewerPacket(ws, meta, packet){
    const { type, body } = packet;
    if(type === "auth.elevate"){
        const ok = !ADMIN_TOKEN || tokensEqual(typeof body?.token === "string" ? body.token.trim() : "", ADMIN_TOKEN);
        if(ok) meta.role = "admin";
        sendJson(ws, { type: "auth.elevate", body: { status: ok, role: meta.role, reason: ok ? "" : "Invalid admin token" } });
        return;
    }
    if(type === "world.select"){
        const target = String(body?.world || "").trim();
        if(target && worldManagers.has(target)) syncWorldToViewer(ws, target);
        return;
    }
    if(type === "command"){
        if(meta.role !== "admin"){
            sendJson(ws, { type: "message", body: { message: "Read-only viewer: unlock Admin mode to execute commands.", level: "error" } });
            return;
        }
        const cmd = typeof body?.command === "string" ? body.command.trim() : "";
        if(!cmd || cmd.length > 512) return;
        if(!serverClient){
            sendJson(ws, { type: "message", body: { message: "Minecraft server is not connected.", level: "error" } });
            return;
        }
        console.log(`[Cmd] (${meta.name}) > ${cmd}`);
        sendJson(serverClient, { type: "command", body: { command: cmd } });
        return;
    }
    if(type === "viewport" && serverClient){
        const worldX = Number(body?.worldX);
        const worldZ = Number(body?.worldZ);
        const radius = Number(body?.radius);
        if(Number.isFinite(worldX) && Number.isFinite(worldZ) && Number.isFinite(radius)){
            sendJson(serverClient, { type: "viewport", body: { world: meta.world, worldX: Math.round(worldX), worldZ: Math.round(worldZ), radius: Math.max(1, Math.min(32, Math.round(radius))) } });
        }
    }
}

function handlePacket(ws, packet){
    if(!packet || typeof packet !== "object" || typeof packet.type !== "string") return;
    const { type, body } = packet;
    if(type === "login.server"){
        handleServerLogin(ws, body);
        return;
    }
    if(type === "login.viewer"){
        handleViewerLogin(ws, body);
        return;
    }
    if(ws === serverClient){
        handleServerPacket(packet);
        return;
    }
    const meta = viewers.get(ws);
    if(!meta || !meta.authed) return;
    handleViewerPacket(ws, meta, packet);
}

const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if(urlPath === "/config.json"){
        const payload = JSON.stringify({ host: ATLAS_HOST || null, bindHost: ATLAS_BIND_HOST, wsPort: WS_PORT, webPort: WEB_PORT, wsUrl: PUBLIC_WS_URL || null, viewerAuthRequired: Boolean(VIEWER_TOKEN), adminAuthRequired: Boolean(ADMIN_TOKEN) });
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(payload);
        return;
    }
    if(urlPath === "/health"){
        const payload = JSON.stringify({ status: "ok", serverConnected: Boolean(serverClient), viewers: viewers.size, worlds: getWorldNames().length, chunks: getTotalChunks() });
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(payload);
        return;
    }
    const filePath = resolveStaticPath(urlPath);
    if(!filePath){
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("403 Forbidden");
        return;
    }
    fs.readFile(filePath, (err, content) => {
        if(err){
            res.writeHead(404, { "Content-Type": "text/plain" });
            res.end('404 Not Found (Run "npm run build" or "npm run dev" for Vite development)');
            return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
        res.end(content);
    });
});

server.listen(WEB_PORT, ATLAS_BIND_HOST, () => {
    const displayHost = ATLAS_HOST || "127.0.0.1";
    console.log(`[Supervisor] Web: http://${displayHost}:${WEB_PORT}`);
    console.log(`[Supervisor] Config: http://${displayHost}:${WEB_PORT}/config.json`);
    console.log(`[Supervisor] Health: http://${displayHost}:${WEB_PORT}/health`);
});

const wss = new WebSocket.Server({ host: ATLAS_BIND_HOST, port: WS_PORT, maxPayload: MAX_WS_PAYLOAD });
console.log(`[Supervisor] WS: ws://${ATLAS_HOST || "127.0.0.1"}:${WS_PORT} (serverAuth=${Boolean(SERVER_TOKEN)}, adminAuth=${Boolean(ADMIN_TOKEN)}, viewerAuth=${Boolean(VIEWER_TOKEN)})`);

loadData();
const autosaveTimer = setInterval(() => { saveDataAsync(); }, AUTOSAVE_MS);

if(process.platform === "win32"){
    const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout });
    rl.on("SIGINT", () => process.emit("SIGINT"));
}

function shutdown(){
    console.log("\n[System] Stopping...");
    clearInterval(autosaveTimer);
    saveDataSync();
    wss.close(() => server.close(() => process.exit(0)));
    setTimeout(() => process.exit(0), 1500).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

wss.on("connection", (ws) => {
    sendJson(ws, { type: "challenge", body: { viewerAuthRequired: Boolean(VIEWER_TOKEN), adminAuthRequired: Boolean(ADMIN_TOKEN) } });
    ws.on("message", (message) => {
        try{
            const text = typeof message === "string" ? message : message.toString("utf8");
            handlePacket(ws, JSON.parse(text));
        }catch(e){
            console.error("[WS] Invalid JSON:", e.message);
        }
    });
    ws.on("close", () => {
        if(ws === serverClient){
            console.log("[WS] Server (PHP) disconnected");
            serverClient = null;
            serverName = "";
            players.clear();
            broadcastToViewers({ type: "server.status", body: { connected: false, name: "" } });
            broadcastToViewers({ type: "info", body: buildInfoPayload() });
        }else if(viewers.delete(ws)){
            broadcastToViewers({ type: "info", body: buildInfoPayload() });
        }
    });
});
