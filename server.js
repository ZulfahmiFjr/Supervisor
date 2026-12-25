const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const WebSocket = require("ws");
const zlib = require("zlib");
const { OP_CHUNKS, OP_PALETTE, isBinaryFrame, packLegacyChunk, encodeChunkBatch, encodePaletteFrame, decodeBinaryFrame, encodeDiskWorld, decodeDiskWorld } = require("./protocol/binary");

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
const globalPalette = new Map();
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

function ingestPalette(palette){
    if(!palette || typeof palette !== "object") return [];
    const added = [];
    for(const [k, v] of Object.entries(palette)){
        const id = Number(k);
        if(!Number.isFinite(id) || id < 0 || id > 65535) continue;
        const name = String(v || "").trim();
        if(!name) continue;
        if(globalPalette.get(id) !== name){
            globalPalette.set(id, name);
            added.push([id, name]);
        }
    }
    return added;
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

function sendBinary(ws, buf){
    if(ws && ws.readyState === WebSocket.OPEN) ws.send(buf, { binary: true });
}

function buildInfoPayload(){
    const base = (lastServerInfo && typeof lastServerInfo === "object") ? lastServerInfo : {};
    return { ...base, engine: "node", binaryProtocol: "SVB1", tileEngine: false, serverName: serverName || base.serverName || "", serverConnected: Boolean(serverClient), viewers: viewers.size, playersOnline: players.size, worlds: getWorldNames(), cachedChunks: getTotalChunks(), timestamp: Date.now() };
}

function broadcastToViewers(packet, filterFn){
    const msg = JSON.stringify(packet);
    for(const [client, meta] of viewers.entries()){
        if(client.readyState !== WebSocket.OPEN || !meta.authed) continue;
        if(filterFn && !filterFn(meta)) continue;
        client.send(msg);
    }
}

function broadcastBinaryToViewers(buf, filterFn){
    for(const [client, meta] of viewers.entries()){
        if(client.readyState !== WebSocket.OPEN || !meta.authed) continue;
        if(filterFn && !filterFn(meta)) continue;
        client.send(buf, { binary: true });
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
                const inflated = zlib.gunzipSync(fs.readFileSync(fullPath));
                const decoded = decodeDiskWorld(inflated, fallbackName);
                ingestPalette(decoded.palette);
                const storage = getWorldStorage(decoded.world);
                for(const chunk of decoded.chunks) storage.set(`${chunk.x}:${chunk.z}`, chunk);
                console.log(`[System] [${decoded.world}] Loaded ${storage.size} chunks`);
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
        const palEntries = Array.from(globalPalette.entries());
        for(const worldName of targets){
            const chunkMap = worldManagers.get(worldName);
            if(!chunkMap || chunkMap.size === 0) continue;
            const fileName = `${sanitizeWorldFile(worldName)}.bin`;
            const fullPath = path.resolve(CACHE_DIR, fileName);
            if(!fullPath.startsWith(CACHE_DIR + path.sep)) continue;
            const tmpPath = `${fullPath}.tmp`;
            try{
                const raw = encodeDiskWorld(worldName, Array.from(chunkMap.values()), palEntries);
                const compressed = await new Promise((resolve, reject) => zlib.gzip(raw, { level: 6 }, (err, buf) => err ? reject(err) : resolve(buf)));
                await fs.promises.writeFile(tmpPath, compressed);
                await fs.promises.rename(tmpPath, fullPath);
                console.log(`[System] Saved ${fileName} (${chunkMap.size} chunks, SVW2)`);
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
    const palEntries = Array.from(globalPalette.entries());
    for(const worldName of Array.from(dirtyWorlds)){
        const chunkMap = worldManagers.get(worldName);
        if(!chunkMap || chunkMap.size === 0) continue;
        const fileName = `${sanitizeWorldFile(worldName)}.bin`;
        const fullPath = path.resolve(CACHE_DIR, fileName);
        if(!fullPath.startsWith(CACHE_DIR + path.sep)) continue;
        const tmpPath = `${fullPath}.tmp`;
        try{
            const raw = encodeDiskWorld(worldName, Array.from(chunkMap.values()), palEntries);
            const compressed = zlib.gzipSync(raw, { level: 6 });
            fs.writeFileSync(tmpPath, compressed);
            fs.renameSync(tmpPath, fullPath);
            dirtyWorlds.delete(worldName);
            console.log(`[System] Saved ${fileName} (${chunkMap.size} chunks, SVW2)`);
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
    sendJson(ws, { type: "world.active", body: { world: targetWorld, totalChunks: allChunks.length, tileEngine: false } });
    if(globalPalette.size > 0) sendBinary(ws, encodePaletteFrame(Array.from(globalPalette.entries()), true));
    if(allChunks.length === 0) return;
    console.log(`[Sync] Sending ${allChunks.length} chunks (${targetWorld}, SVB1) to viewer...`);
    const BATCH_SIZE = 64;
    let index = 0;
    function sendNextBatch(){
        if(ws.readyState !== WebSocket.OPEN) return;
        const current = viewers.get(ws);
        if(!current || current.syncSeq !== seq) return;
        if(index >= allChunks.length) return;
        const batch = allChunks.slice(index, index + BATCH_SIZE);
        sendBinary(ws, encodeChunkBatch(targetWorld, batch, [], true));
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
    sendJson(ws, { type: "login.server", body: { status: true, message: "Connected to Supervisor", req_sync: true, binaryProtocol: "SVB1" } });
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
    sendJson(ws, { type: "login.viewer", body: { status: true, role, engine: "node", binaryProtocol: "SVB1", tileEngine: false, adminAuthRequired: Boolean(ADMIN_TOKEN), viewerAuthRequired: Boolean(VIEWER_TOKEN), serverConnected: Boolean(serverClient), serverName, worlds, activeWorld: requestedWorld } });
    sendJson(ws, { type: "info", body: buildInfoPayload() });
    if(logHistory.length > 0) sendJson(ws, { type: "log.history", body: { entries: logHistory } });
    syncWorldToViewer(ws, requestedWorld);
    syncPlayersToViewer(ws);
    broadcastToViewers({ type: "info", body: buildInfoPayload() });
}

function handleServerBinary(buf){
    const decoded = decodeBinaryFrame(buf);
    if(!decoded) return;
    if(decoded.opcode === OP_PALETTE){
        const added = ingestPalette(decoded.palette);
        if(added.length > 0) broadcastBinaryToViewers(encodePaletteFrame(added, false));
        return;
    }
    if(decoded.opcode === OP_CHUNKS && decoded.chunks.length > 0){
        const wName = String(decoded.world || "world").trim() || "world";
        const addedPal = ingestPalette(decoded.palette);
        const storage = getWorldStorage(wName);
        for(const ch of decoded.chunks) storage.set(`${ch.x}:${ch.z}`, ch);
        dirtyWorlds.add(wName);
        const frame = encodeChunkBatch(wName, decoded.chunks, addedPal, true);
        broadcastBinaryToViewers(frame, (meta) => meta.world === wName);
    }
}

function handleServerPacket(packet){
    const { type, body } = packet;
    if(type === "info"){
        lastServerInfo = body || null;
        broadcastToViewers({ type: "info", body: buildInfoPayload() });
        return;
    }
    if(type === "palette" && body?.palette){
        const added = ingestPalette(body.palette);
        if(added.length > 0) broadcastBinaryToViewers(encodePaletteFrame(added, false));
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
        const addedPal = ingestPalette(body.chunk.palette);
        const packed = packLegacyChunk(body.chunk, body.chunk.world || "world");
        if(!packed) return;
        const storage = getWorldStorage(packed.world);
        storage.set(`${packed.x}:${packed.z}`, packed);
        dirtyWorlds.add(packed.world);
        broadcastBinaryToViewers(encodeChunkBatch(packed.world, [packed], addedPal, true), (meta) => meta.world === packed.world);
        return;
    }
    if(type === "sector" && Array.isArray(body?.chunks)){
        const grouped = new Map();
        const addedPal = [];
        for(const raw of body.chunks){
            if(raw?.palette) addedPal.push(...ingestPalette(raw.palette));
            const packed = packLegacyChunk(raw, body.world || "world");
            if(!packed) continue;
            const storage = getWorldStorage(packed.world);
            storage.set(`${packed.x}:${packed.z}`, packed);
            dirtyWorlds.add(packed.world);
            if(!grouped.has(packed.world)) grouped.set(packed.world, []);
            grouped.get(packed.world).push(packed);
        }
        for(const [wName, list] of grouped.entries()){
            broadcastBinaryToViewers(encodeChunkBatch(wName, list, addedPal, true), (meta) => meta.world === wName);
        }
        if(Array.isArray(body.entities) && body.entities.length > 0) broadcastToViewers({ type: "sector", body: { entities: body.entities } });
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

function lookupBlock(worldName, wx, wz){
    const storage = worldManagers.get(worldName);
    if(!storage) return null;
    const cx = Math.floor(wx / 16);
    const cz = Math.floor(wz / 16);
    const chunk = storage.get(`${cx}:${cz}`);
    if(!chunk) return null;
    const rx = ((wx % 16) + 16) % 16;
    const rz = ((wz % 16) + 16) % 16;
    const idx = (rx << 4) | rz;
    const id = chunk.ids[idx];
    const rawName = globalPalette.get(id);
    return { world: worldName, x: wx, z: wz, y: chunk.ys[idx], d: chunk.ds[idx], id, block: rawName ? rawName.replace(/^minecraft:/i, "") : `block#${id}`, chunkX: cx, chunkZ: cz };
}

const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
    const urlPath = parsedUrl.pathname;
    if(urlPath === "/config.json"){
        const payload = JSON.stringify({ engine: "node", binaryProtocol: "SVB1", tileEngine: false, host: ATLAS_HOST || null, bindHost: ATLAS_BIND_HOST, wsPort: WS_PORT, webPort: WEB_PORT, wsUrl: PUBLIC_WS_URL || null, viewerAuthRequired: Boolean(VIEWER_TOKEN), adminAuthRequired: Boolean(ADMIN_TOKEN) });
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(payload);
        return;
    }
    if(urlPath === "/health"){
        const payload = JSON.stringify({ status: "ok", engine: "node", binaryProtocol: "SVB1", tileEngine: false, serverConnected: Boolean(serverClient), viewers: viewers.size, worlds: getWorldNames().length, chunks: getTotalChunks() });
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(payload);
        return;
    }
    if(urlPath === "/api/block"){
        const w = String(parsedUrl.searchParams.get("world") || "").trim();
        const x = Number(parsedUrl.searchParams.get("x"));
        const z = Number(parsedUrl.searchParams.get("z"));
        if(!w || !Number.isFinite(x) || !Number.isFinite(z)){
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ found: false }));
            return;
        }
        const cell = lookupBlock(w, Math.floor(x), Math.floor(z));
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify(cell ? { found: true, ...cell } : { found: false }));
        return;
    }
    const rawPath = (req.url || "/").split("?")[0];
    const filePath = resolveStaticPath(rawPath);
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
    console.log(`[Supervisor:Node] Web: http://${displayHost}:${WEB_PORT}`);
    console.log(`[Supervisor:Node] Config: http://${displayHost}:${WEB_PORT}/config.json`);
    console.log(`[Supervisor:Node] Health: http://${displayHost}:${WEB_PORT}/health`);
});

const wss = new WebSocket.Server({ host: ATLAS_BIND_HOST, port: WS_PORT, maxPayload: MAX_WS_PAYLOAD });
console.log(`[Supervisor:Node] WS: ws://${ATLAS_HOST || "127.0.0.1"}:${WS_PORT} (SVB1, serverAuth=${Boolean(SERVER_TOKEN)}, adminAuth=${Boolean(ADMIN_TOKEN)}, viewerAuth=${Boolean(VIEWER_TOKEN)})`);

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
    sendJson(ws, { type: "challenge", body: { engine: "node", binaryProtocol: "SVB1", tileEngine: false, viewerAuthRequired: Boolean(VIEWER_TOKEN), adminAuthRequired: Boolean(ADMIN_TOKEN) } });
    ws.on("message", (message, isBinary) => {
        try{
            const buf = Buffer.isBuffer(message) ? message : Buffer.from(message);
            if(isBinary || isBinaryFrame(buf)){
                if(ws === serverClient) handleServerBinary(buf);
                return;
            }
            handlePacket(ws, JSON.parse(buf.toString("utf8")));
        }catch(e){
            console.error("[WS] Invalid message:", e.message);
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
