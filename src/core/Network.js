import { decodeBinaryFrame, BinaryOpcodes } from './BinaryProtocol.js';

const TOKEN_STORAGE_KEY = 'supervisor_auth_token';

export class Network{

    constructor(app){
        this.app = app;
        this.socket = null;
        this.url = '';
        this.manualUrl = null;
        this.reconnectTimer = null;
        this.viewportInterval = null;
        this.isConnected = false;
        this.isAuthed = false;
        this.serverConnected = false;
        this.serverName = '';
        this.role = 'viewer';
        this.engine = 'node';
        this.tileEngine = false;
        this.worldChunkCount = 0;
        this.worldCenter = { x: 0, z: 0, y: 64 };
        this.centeredWorlds = new Set();
        this.isoRefreshTimer = null;
        this.adminAuthRequired = false;
        this.viewerAuthRequired = false;
        this.lastInfo = null;
        this.token = this._loadToken();
        window.atlas = this.app;
    }

    _loadToken(){
        try{
            return sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
        }catch(_){
            return '';
        }
    }

    setToken(token){
        this.token = typeof token === 'string' ? token.trim() : '';
        try{
            if(this.token) sessionStorage.setItem(TOKEN_STORAGE_KEY, this.token);
            else sessionStorage.removeItem(TOKEN_STORAGE_KEY);
        }catch(_){}
    }

    submitToken(token){
        this.setToken(token);
        if(!this.isConnected){
            this.connect(this.manualUrl);
            return;
        }
        if(!this.isAuthed){
            this.send('login.viewer', { name: 'Supervisor', world: this.app.chunkManager.getActiveWorld(), token: this.token });
            return;
        }
        if(this.role !== 'admin' && this.adminAuthRequired){
            this.send('auth.elevate', { token: this.token });
            return;
        }
        this.send('login.viewer', { name: 'Supervisor', world: this.app.chunkManager.getActiveWorld(), token: this.token });
    }

    selectWorld(worldName){
        const target = String(worldName || '').trim();
        if(!target) return;
        this.app.chunkManager.setActiveWorld(target);
        this.app.renderer.setActiveWorld(target);
        if(!this.tileEngine){
            const existing = this.app.chunkManager.getAllChunks(target);
            this.app.renderer.rebuildFromChunks(existing);
        }
        this.app.ui.setActiveWorld(target);
        if(this.isConnected) this.send('world.select', { world: target });
    }

    async refreshTileManifest(worldName = null){
        if(!this.tileEngine) return;
        const world = worldName || this.app.chunkManager.getActiveWorld();
        const mode = this.app.renderer.viewport.mode;
        const rot = this.app.renderer.viewport.rotation & 3;
        try{
            const res = await fetch(`/api/tiles?world=${encodeURIComponent(world)}&mode=${encodeURIComponent(mode)}&rot=${rot}`, { cache: 'no-store' });
            if(!res.ok) return;
            const data = await res.json();
            if(data?.world !== this.app.chunkManager.getActiveWorld()) return;
            if(data?.mode !== this.app.renderer.viewport.mode) return;
            if(mode === 'iso' && (data?.rot & 3) !== (this.app.renderer.viewport.rotation & 3)) return;
            if(Number.isFinite(data?.totalChunks)) this.worldChunkCount = data.totalChunks;
            if(data?.center && Number.isFinite(data.center.x) && Number.isFinite(data.center.z)){
                this.worldCenter = { x: data.center.x, z: data.center.z, y: Number.isFinite(data.center.y) ? data.center.y : 64 };
                if(!this.centeredWorlds.has(world)){
                    this.centeredWorlds.add(world);
                    this.app.renderer.viewport.moveTo(this.worldCenter.x, this.worldCenter.z, this.worldCenter.y);
                }
            }
            this.app.renderer.setServerTileManifest(world, data.tiles || []);
        }catch(_){}
    }

    sendConsoleCommand(cmdString){
        if(!cmdString || cmdString.trim() === '') return;
        if(this.role !== 'admin'){
            this.app.ui.log('Mode Viewer (read-only). Buka kunci Token Admin untuk mengirim command.', 'error', 'server');
            return;
        }
        this.send('command', { command: cmdString.trim() });
    }

    async connect(url){
        this.manualUrl = url ?? null;
        clearTimeout(this.reconnectTimer);
        if(this.socket){
            this.socket.onclose = null;
            try{ this.socket.close(); }catch(_){}
            this.socket = null;
        }
        this.url = this.manualUrl || await this._resolveWsUrl();
        this.app.ui.setConnectionStatus('connecting');
        this.socket = new WebSocket(this.url);
        this.socket.binaryType = 'arraybuffer';
        this.socket.onopen = () => {
            this.isConnected = true;
            this.app.ui.setConnectionStatus('online');
            this.app.ui.log(`Connected to Supervisor (${this.url})`, 'success', 'server');
            this.send('login.viewer', { name: 'Supervisor', world: this.app.chunkManager.getActiveWorld(), token: this.token });
            this._startViewportSync();
        };
        this.socket.onclose = (e) => {
            const reason = e.reason ? ` (${e.reason})` : '';
            this.app.ui.log(`Disconnected from Supervisor${reason}. Reconnecting in 3s...`, 'error', 'server');
            this._cleanup();
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => this.connect(this.manualUrl), 3000);
        };
        this.socket.onerror = (err) => {
            console.error('[Network] WebSocket Error:', err);
        };
        this.socket.onmessage = (event) => {
            if(event.data instanceof ArrayBuffer){
                this._handleBinary(event.data);
                return;
            }
            if(event.data instanceof Blob){
                event.data.arrayBuffer().then((buf) => this._handleBinary(buf)).catch((err) => console.error('[Network] Binary blob error:', err));
                return;
            }
            try{
                this._handlePacket(JSON.parse(event.data));
            }catch(err){
                console.error('[Network] Error decoding packet:', err);
            }
        };
    }

    send(type, body){
        if(this.socket && this.socket.readyState === WebSocket.OPEN){
            this.socket.send(JSON.stringify({ type, body }));
        }
    }

    _cleanup(){
        this.isConnected = false;
        this.isAuthed = false;
        this.serverConnected = false;
        this.role = 'viewer';
        this.worldChunkCount = 0;
        this.worldCenter = { x: 0, z: 0, y: 64 };
        this.centeredWorlds.clear();
        this.app.entityManager.clear();
        this.app.chunkManager.clear();
        this.app.renderer.clearBuffers();
        this.app.renderer.setFollowPlayer(null);
        if(this.viewportInterval) clearInterval(this.viewportInterval);
        this.app.ui.setConnectionStatus('offline');
        this.app.ui.setServerStatus(false, '');
        this.app.ui.setRole(this.role, this.adminAuthRequired);
        this.app.ui.renderPlayers();
    }

    async _resolveWsUrl(){
        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const host = window.location.hostname || 'localhost';
        const input = document.getElementById('connection-input');
        const value = input?.value?.trim();
        if(value && value !== 'auto') return value;
        try{
            const res = await fetch('/config.json', { cache: 'no-store' });
            if(res.ok){
                const cfg = await res.json();
                this.adminAuthRequired = Boolean(cfg?.adminAuthRequired);
                this.viewerAuthRequired = Boolean(cfg?.viewerAuthRequired);
                this.engine = cfg?.engine || 'node';
                this.tileEngine = Boolean(cfg?.tileEngine);
                this.app.renderer.setTileEngine(this.tileEngine, '/tiles');
                if(cfg?.wsUrl) return cfg.wsUrl;
                const targetHost = cfg?.host || host;
                if(cfg?.wsPort) return `${proto}://${targetHost}:${cfg.wsPort}`;
            }
        }catch(_){}
        return `${proto}://${host}:27095`;
    }

    _startViewportSync(){
        if(this.viewportInterval) clearInterval(this.viewportInterval);
        this.viewportInterval = setInterval(() => {
            if(!this.isConnected) return;
            const vpPacket = this.app.renderer.viewport.toPacket(this.app.chunkManager.getActiveWorld());
            this.send('viewport', vpPacket);
        }, 1000);
    }

    async _handleBinary(buffer){
        try{
            const frame = await decodeBinaryFrame(buffer);
            if(!frame) return;
            if(frame.palette) this.app.renderer.blockPainter.ingestPalette(frame.palette);
            if(frame.opcode === BinaryOpcodes.CHUNKS && Array.isArray(frame.chunks)){
                const active = this.app.chunkManager.getActiveWorld();
                for(let i = 0; i < frame.chunks.length; i++){
                    const chunk = this.app.chunkManager.addChunk(frame.chunks[i]);
                    if(!this.tileEngine && chunk.world === active) this.app.renderer.queueChunk(chunk);
                }
                this.app.ui.setWorlds(this.app.chunkManager.getWorlds(), active);
            }
        }catch(err){
            console.error('[Network] Binary frame decode error:', err);
        }
    }

    _handlePacket(packet){
        const { type, body } = packet;
        switch(type){
            case 'challenge':
                this.adminAuthRequired = Boolean(body?.adminAuthRequired);
                this.viewerAuthRequired = Boolean(body?.viewerAuthRequired);
                if(body?.engine) this.engine = body.engine;
                if(body?.tileEngine !== undefined){
                    this.tileEngine = Boolean(body.tileEngine);
                    this.app.renderer.setTileEngine(this.tileEngine, '/tiles');
                }
                break;
            case 'login.viewer':
                this.adminAuthRequired = Boolean(body?.adminAuthRequired);
                this.viewerAuthRequired = Boolean(body?.viewerAuthRequired);
                if(!body?.status){
                    this.isAuthed = false;
                    const errMsg = body?.reason || 'Token required';
                    this.app.ui.log(`Auth failed: ${errMsg}`, 'error', 'server');
                    this.app.ui.openAuthModal('Masukkan token akses untuk terhubung.');
                    if(this.token) this.app.ui.showAuthError(errMsg);
                    return;
                }
                this.isAuthed = true;
                this.role = body.role || 'viewer';
                this.engine = body.engine || this.engine;
                if(body.tileEngine !== undefined){
                    this.tileEngine = Boolean(body.tileEngine);
                    this.app.renderer.setTileEngine(this.tileEngine, '/tiles');
                }
                this.serverConnected = Boolean(body.serverConnected);
                this.serverName = body.serverName || '';
                this.app.ui.setRole(this.role, this.adminAuthRequired);
                this.app.ui.setServerStatus(this.serverConnected, this.serverName);
                this.app.ui.closeAuthModal();
                if(Array.isArray(body.worlds)){
                    this.app.chunkManager.setWorlds(body.worlds);
                    this.app.ui.setWorlds(body.worlds, body.activeWorld || body.worlds[0] || 'world');
                }
                if(body.activeWorld){
                    this.app.chunkManager.setActiveWorld(body.activeWorld);
                    this.app.renderer.setActiveWorld(body.activeWorld);
                }
                break;
            case 'auth.elevate':
                if(body?.status){
                    this.role = body.role || 'admin';
                    this.app.ui.setRole(this.role, this.adminAuthRequired);
                    this.app.ui.closeAuthModal();
                    this.app.ui.log('Admin console unlocked.', 'success', 'server');
                }else{
                    this.app.ui.showAuthError(body?.reason || 'Invalid admin token');
                }
                break;
            case 'server.status':
                this.serverConnected = Boolean(body?.connected);
                this.serverName = body?.name || '';
                if(!this.serverConnected){
                    this.app.entityManager.clear();
                    this.app.renderer.setFollowPlayer(null);
                    this.app.ui.renderPlayers();
                }
                this.app.ui.setServerStatus(this.serverConnected, this.serverName);
                this.app.ui.log(this.serverConnected ? `Minecraft server connected: ${this.serverName}` : 'Minecraft server disconnected.', this.serverConnected ? 'success' : 'error', 'server');
                break;
            case 'worlds':
                if(Array.isArray(body?.worlds)){
                    this.app.chunkManager.setWorlds(body.worlds);
                    this.app.ui.setWorlds(body.worlds, this.app.chunkManager.getActiveWorld());
                }
                break;
            case 'world.active':
                if(body?.world){
                    this.worldChunkCount = Number(body.totalChunks || 0);
                    this.app.chunkManager.setActiveWorld(body.world);
                    this.app.renderer.setActiveWorld(body.world);
                    if(body.tileEngine !== undefined){
                        this.tileEngine = Boolean(body.tileEngine);
                        this.app.renderer.setTileEngine(this.tileEngine, '/tiles');
                    }
                    if(this.tileEngine){
                        if(this.app.renderer.viewport.mode === 'iso'){
                            this.refreshTileManifest(body.world);
                        }else{
                            this.app.renderer.setServerTileManifest(body.world, body.tiles || []);
                        }
                    }else{
                        this.app.renderer.rebuildFromChunks(this.app.chunkManager.getAllChunks(body.world));
                    }
                    if(body.center && Number.isFinite(body.center.x) && Number.isFinite(body.center.z)){
                        this.worldCenter = { x: body.center.x, z: body.center.z, y: Number.isFinite(body.center.y) ? body.center.y : 64 };
                        if(!this.centeredWorlds.has(body.world)){
                            this.centeredWorlds.add(body.world);
                            this.app.renderer.viewport.moveTo(this.worldCenter.x, this.worldCenter.z, this.worldCenter.y);
                        }
                    }
                    this.app.ui.setActiveWorld(body.world);
                }
                break;
            case 'tile.dirty':
                if(body?.world === this.app.chunkManager.getActiveWorld() && Array.isArray(body.tiles)){
                    if(Number.isFinite(body.totalChunks)) this.worldChunkCount = body.totalChunks;
                    if(this.app.renderer.viewport.mode === 'iso'){
                        clearTimeout(this.isoRefreshTimer);
                        this.isoRefreshTimer = setTimeout(() => this.refreshTileManifest(body.world), 250);
                    }else{
                        for(let i = 0; i < body.tiles.length; i++){
                            const t = body.tiles[i];
                            this.app.renderer.markServerTileDirty(t.tx, t.tz, t.rev);
                        }
                    }
                }
                break;
            case 'chunk':
                if(body?.chunk){
                    const chunk = this.app.chunkManager.addChunk(body.chunk);
                    this.app.ui.setWorlds(this.app.chunkManager.getWorlds(), this.app.chunkManager.getActiveWorld());
                    if(!this.tileEngine && chunk.world === this.app.chunkManager.getActiveWorld()) this.app.renderer.queueChunk(chunk);
                }
                break;
            case 'sector':
                if(body?.chunks) this._handleBulkChunks(body.chunks, body.world);
                if(Array.isArray(body?.entities)) body.entities.forEach((e) => this._handleEntityUpdate(e));
                break;
            case 'player.join':
                if(body?.eid !== undefined){
                    this.app.entityManager.addPlayer(body.eid, body);
                    this.app.ui.renderPlayers();
                    this.app.ui.log(`Player ${body.name || 'Unknown'} joined the game.`, 'success', 'server');
                }
                break;
            case 'player.leave':
                if(body?.eid !== undefined){
                    const prev = this.app.entityManager.getPlayer(body.eid);
                    const leaverName = body.name || prev?.name || 'Unknown';
                    if(this.app.renderer.followPlayerEid === body.eid) this.app.ui.stopFollow();
                    this.app.entityManager.removePlayer(body.eid);
                    this.app.ui.renderPlayers();
                    this.app.ui.log(`Player ${leaverName} left the game.`, 'error', 'server');
                }
                break;
            case 'player.face':
                if(body?.eid !== undefined && body?.pixelArray){
                    this.app.entityManager.updateFace(body.eid, body.pixelArray);
                    this.app.ui.renderPlayers();
                }
                break;
            case 'entity.position':
                if(body?.eid !== undefined && body?.position){
                    this.app.entityManager.updatePosition(body.eid, body.position, body.world || null);
                }
                break;
            case 'viewport':
                if(body?.worldX !== undefined && body?.worldZ !== undefined){
                    this.app.renderer.viewport.moveTo(body.worldX, body.worldZ);
                }
                break;
            case 'info':
                this.lastInfo = body || null;
                if(body?.serverConnected !== undefined) this.app.ui.setServerStatus(Boolean(body.serverConnected), body.serverName || this.serverName);
                if(Array.isArray(body?.worlds)){
                    this.app.chunkManager.setWorlds(body.worlds);
                    this.app.ui.setWorlds(body.worlds, this.app.chunkManager.getActiveWorld());
                }
                this.app.ui.updateServerInfo(body);
                break;
            case 'log':
                if(body?.message !== undefined) this.app.ui.log(String(body.message), body.level || 'info', 'server');
                break;
            case 'message':
                if(body?.message !== undefined) this.app.ui.log(String(body.message), body.level || 'info', 'server');
                break;
            case 'player.message':
                if(body?.message !== undefined){
                    const p = this.app.entityManager.getPlayer(body.eid);
                    const sender = p?.name || body.name || 'Unknown';
                    this.app.ui.log(`<${sender}> ${body.message}`, 'chat', 'chat');
                }
                break;
            case 'log.history':
                if(Array.isArray(body?.entries)){
                    for(const entry of body.entries){
                        if(entry.type === 'player.message') this.app.ui.log(`<${entry.name || 'Unknown'}> ${entry.message}`, 'chat', 'chat', entry.time);
                        else this.app.ui.log(String(entry.message || ''), entry.level || 'info', 'server', entry.time);
                    }
                }
                break;
            default:
                console.debug('[Network] Unhandled packet:', type);
                break;
        }
    }

    _handleBulkChunks(data, fallbackWorld){
        let chunks = [];
        if(typeof data === 'string'){
            try{
                chunks = JSON.parse(atob(data));
            }catch(e){
                console.error('[Network] Failed to parse Base64 sector:', e);
                return;
            }
        }else if(Array.isArray(data)){
            chunks = data;
        }else{
            return;
        }
        const active = this.app.chunkManager.getActiveWorld();
        for(let i = 0; i < chunks.length; i++){
            try{
                const raw = chunks[i];
                if(fallbackWorld && !raw.world) raw.world = fallbackWorld;
                const chunk = this.app.chunkManager.addChunk(raw);
                if(!this.tileEngine && chunk.world === active) this.app.renderer.queueChunk(chunk);
            }catch(_){}
        }
        this.app.ui.setWorlds(this.app.chunkManager.getWorlds(), active);
    }

    _handleEntityUpdate(entity){
        if(!entity || entity.eid === undefined) return;
        if(entity.type === 'player') this.app.entityManager.addPlayer(entity.eid, entity);
        else this.app.entityManager.addEntity(entity.eid, entity);
    }
}
