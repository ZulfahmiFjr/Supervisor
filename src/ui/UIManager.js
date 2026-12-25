const MC_COLORS = { '0': '#64748b', '1': '#3b82f6', '2': '#22c55e', '3': '#06b6d4', '4': '#ef4444', '5': '#a855f7', '6': '#f59e0b', '7': '#cbd5e1', '8': '#94a3b8', '9': '#60a5fa', a: '#4ade80', b: '#22d3ee', c: '#f87171', d: '#e879f9', e: '#facc15', f: '#f8fafc' };
const MAX_LOGS = 500;
const MAX_HISTORY = 50;
const MAX_TPS_SAMPLES = 60;
const ROT_LABELS = ['N', 'E', 'S', 'W'];
const VIEW_MODE_KEY = 'supervisor_view_mode';
const VIEW_ROT_KEY = 'supervisor_view_rot';

export class UIManager{

    constructor(app){
        this.app = app;
        this.activeTab = 'players';
        this.logFilter = 'all';
        this.cmdHistory = [];
        this.cmdHistoryIdx = -1;
        this.tpsSamples = [];
        this.serverInfo = {};
        this.dom = {
            wsDot: document.getElementById('ws-status-dot'),
            wsText: document.getElementById('ws-status-text'),
            serverBadge: document.getElementById('server-status-badge'),
            worldSelect: document.getElementById('world-select'),
            btnRotateIso: document.getElementById('btn-rotate-iso'),
            btnFollowStop: document.getElementById('btn-follow-stop'),
            btnZoomIn: document.getElementById('btn-zoom-in'),
            btnZoomOut: document.getElementById('btn-zoom-out'),
            btnResetView: document.getElementById('btn-reset-view'),
            btnAuthRole: document.getElementById('btn-auth-role'),
            mobileMenuBtn: document.getElementById('mobile-menu-btn'),
            mobileCloseBtn: document.getElementById('mobile-close-btn'),
            mobileBackdrop: document.getElementById('mobile-backdrop'),
            sidebarPanel: document.getElementById('sidebar-panel'),
            logOutput: document.getElementById('log-output'),
            consoleInput: document.getElementById('console-input'),
            btnSend: document.getElementById('console-send'),
            btnClear: document.getElementById('console-clear'),
            tabPlayersBadge: document.getElementById('tab-players-badge'),
            playerSearch: document.getElementById('player-search'),
            playersList: document.getElementById('players-list'),
            playersEmpty: document.getElementById('players-empty'),
            statsTps: document.getElementById('stats-tps-value'),
            statsMemory: document.getElementById('stats-memory-value'),
            statsPlayers: document.getElementById('stats-players-value'),
            statsViewers: document.getElementById('stats-viewers-value'),
            statsChunks: document.getElementById('stats-chunks-value'),
            statsTotalChunks: document.getElementById('stats-total-chunks-value'),
            statsBuffers: document.getElementById('stats-buffers-value'),
            statsFps: document.getElementById('stats-fps-value'),
            statsTpsRange: document.getElementById('stats-tps-range'),
            tpsPath: document.getElementById('tps-sparkline-path'),
            statsServerName: document.getElementById('stats-server-name'),
            statsActiveWorld: document.getElementById('stats-active-world'),
            statsEntities: document.getElementById('stats-entities-value'),
            statsRole: document.getElementById('stats-role-value'),
            checkGrid: document.getElementById('render-chunk-grid'),
            checkOutline: document.getElementById('render-buffer-outlines'),
            checkAxis: document.getElementById('render-axis-lines'),
            checkPlayers: document.getElementById('render-player-markers'),
            checkCoords: document.getElementById('render-mouse-tooltip'),
            checkCrosshair: document.getElementById('render-crosshair'),
            checkHillshade: document.getElementById('render-hillshade'),
            checkContours: document.getElementById('render-contours'),
            checkWaterDepth: document.getElementById('render-water-depth'),
            inputX: document.getElementById('x-offset-input'),
            inputZ: document.getElementById('z-offset-input'),
            inputScale: document.getElementById('scale-input'),
            btnJumpCoords: document.getElementById('btn-jump-coords'),
            btnSettingsReset: document.getElementById('btn-settings-reset'),
            connectionInput: document.getElementById('connection-input'),
            btnReconnect: document.getElementById('btn-reconnect'),
            btnOpenAuth: document.getElementById('btn-open-auth'),
            authModal: document.getElementById('auth-modal'),
            authModalDesc: document.getElementById('auth-modal-desc'),
            authModalClose: document.getElementById('auth-modal-close'),
            authTokenInput: document.getElementById('auth-token-input'),
            authModalError: document.getElementById('auth-modal-error'),
            authTokenSubmit: document.getElementById('auth-token-submit'),
            authTokenClear: document.getElementById('auth-token-clear')
        };
    }

    setup(){
        this._setupTabs();
        this._setupConsole();
        this._setupToolbar();
        this._setupSettings();
        this._setupAuthModal();
        this._setupMobileDrawer();
        this.dom.playerSearch?.addEventListener('input', () => this.renderPlayers());
        this.renderPlayers();
    }

    _setupTabs(){
        document.querySelectorAll('.tab-btn').forEach((btn) => {
            btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
        });
    }

    switchTab(tabName){
        this.activeTab = tabName || 'players';
        document.querySelectorAll('.tab-btn').forEach((btn) => {
            const active = btn.dataset.tab === this.activeTab;
            btn.className = active ? 'tab-btn px-2 py-1.5 text-xs font-medium rounded-md bg-indigo-600 text-white transition' : 'tab-btn px-2 py-1.5 text-xs font-medium rounded-md bg-slate-800 text-slate-300 hover:bg-slate-700 transition';
        });
        document.querySelectorAll('.tab-panel').forEach((panel) => {
            panel.classList.toggle('hidden', panel.id !== `tab-panel-${this.activeTab}`);
        });
        if(this.activeTab === 'players') this.renderPlayers();
    }

    _setupConsole(){
        this.dom.btnSend?.addEventListener('click', () => this._handleConsoleSend());
        this.dom.consoleInput?.addEventListener('keydown', (e) => {
            if(e.key === 'Enter'){
                this._handleConsoleSend();
            }else if(e.key === 'ArrowUp' && this.cmdHistory.length > 0){
                e.preventDefault();
                this.cmdHistoryIdx = Math.min(this.cmdHistory.length - 1, this.cmdHistoryIdx + 1);
                this.dom.consoleInput.value = this.cmdHistory[this.cmdHistory.length - 1 - this.cmdHistoryIdx];
            }else if(e.key === 'ArrowDown'){
                e.preventDefault();
                if(this.cmdHistoryIdx <= 0){
                    this.cmdHistoryIdx = -1;
                    this.dom.consoleInput.value = '';
                }else{
                    this.cmdHistoryIdx--;
                    this.dom.consoleInput.value = this.cmdHistory[this.cmdHistory.length - 1 - this.cmdHistoryIdx];
                }
            }
        });
        this.dom.btnClear?.addEventListener('click', () => {
            if(this.dom.logOutput) this.dom.logOutput.innerHTML = '';
        });
        document.querySelectorAll('.log-filter-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                this.logFilter = btn.dataset.logFilter || 'all';
                document.querySelectorAll('.log-filter-btn').forEach((b) => {
                    const active = b.dataset.logFilter === this.logFilter;
                    b.className = active ? 'log-filter-btn active px-2 py-0.5 text-[11px] rounded bg-indigo-600 text-white' : 'log-filter-btn px-2 py-0.5 text-[11px] rounded bg-slate-800 text-slate-300 hover:bg-slate-700';
                });
                this._applyLogFilter();
            });
        });
    }

    _setupToolbar(){
        this.dom.worldSelect?.addEventListener('change', (e) => {
            this.app.network.selectWorld(e.target.value);
        });
        this.dom.btnZoomIn?.addEventListener('click', () => {
            const vp = this.app.renderer.viewport;
            vp.zoomAt(vp.scale * 1.25, vp.width / 2, vp.height / 2);
        });
        this.dom.btnZoomOut?.addEventListener('click', () => {
            const vp = this.app.renderer.viewport;
            vp.zoomAt(vp.scale / 1.25, vp.width / 2, vp.height / 2);
        });
        this.dom.btnResetView?.addEventListener('click', () => {
            this.stopFollow();
            this.app.renderer.viewport.reset();
            const c = this.app.network?.worldCenter;
            if(c && Number.isFinite(c.x) && Number.isFinite(c.z)) this.app.renderer.viewport.moveTo(c.x, c.z, c.y ?? 64);
        });
        this.dom.btnFollowStop?.addEventListener('click', () => this.stopFollow());
        this.dom.btnAuthRole?.addEventListener('click', () => this.openAuthModal());
        document.querySelectorAll('.view-mode-btn').forEach((btn) => {
            btn.addEventListener('click', () => this.setViewMode(btn.dataset.viewMode));
        });
        this.dom.btnRotateIso?.addEventListener('click', () => this.rotateIso());
        window.addEventListener('keydown', (e) => {
            const tag = document.activeElement?.tagName;
            if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            if(e.key === '1') this.setViewMode('2d');
            else if(e.key === '2') this.setViewMode('25d');
            else if(e.key === '3') this.setViewMode('iso');
            else if((e.key === 'r' || e.key === 'R') && this.app.renderer.viewport.mode === 'iso') this.rotateIso();
        });
        let savedMode = '25d';
        let savedRot = 0;
        try{
            savedMode = localStorage.getItem(VIEW_MODE_KEY) || '25d';
            savedRot = Number(localStorage.getItem(VIEW_ROT_KEY) || 0) || 0;
        }catch(_){}
        this.setViewMode(savedMode, savedRot, false);
    }

    setViewMode(mode, rot = this.app.renderer.viewport.rotation, notifyNetwork = true){
        const valid = (mode === '2d' || mode === '25d' || mode === 'iso') ? mode : '25d';
        if(this.app.network?.isConnected && !this.app.network.tileEngine && valid === 'iso'){
            this.log('Mode Iso 3D memerlukan Rust Tile Engine (supervisor-server).', 'error', 'server');
            return;
        }
        const validRot = ((Number(rot) || 0) % 4 + 4) % 4;
        this.app.renderer.setViewMode(valid, validRot);
        try{
            localStorage.setItem(VIEW_MODE_KEY, valid);
            localStorage.setItem(VIEW_ROT_KEY, String(validRot));
        }catch(_){}
        document.querySelectorAll('.view-mode-btn').forEach((btn) => {
            const active = btn.dataset.viewMode === valid;
            btn.className = active ? 'view-mode-btn px-2 py-0.5 text-[11px] rounded bg-indigo-600 text-white font-medium' : 'view-mode-btn px-2 py-0.5 text-[11px] rounded text-slate-300 hover:text-white';
        });
        if(this.dom.btnRotateIso){
            this.dom.btnRotateIso.textContent = `↻ ${ROT_LABELS[validRot]}`;
            this.dom.btnRotateIso.classList.toggle('hidden', valid !== 'iso');
        }
        if(notifyNetwork && this.app.network?.tileEngine) this.app.network.refreshTileManifest();
    }

    rotateIso(){
        const nextRot = ((this.app.renderer.viewport.rotation & 3) + 1) & 3;
        this.setViewMode('iso', nextRot, true);
    }

    _setupSettings(){
        this._bindToggle(this.dom.checkGrid, () => this.app.renderer.showGrid, (v) => { this.app.renderer.showGrid = v; });
        this._bindToggle(this.dom.checkOutline, () => this.app.renderer.showOutlines, (v) => { this.app.renderer.showOutlines = v; });
        this._bindToggle(this.dom.checkAxis, () => this.app.renderer.showAxis, (v) => { this.app.renderer.showAxis = v; });
        this._bindToggle(this.dom.checkPlayers, () => this.app.renderer.showPlayers, (v) => { this.app.renderer.showPlayers = v; });
        this._bindToggle(this.dom.checkCoords, () => this.app.renderer.showCoords, (v) => { this.app.renderer.showCoords = v; });
        this._bindToggle(this.dom.checkCrosshair, () => this.app.renderer.showCrosshair, (v) => { this.app.renderer.showCrosshair = v; });
        this._bindToggle(this.dom.checkHillshade, () => this.app.renderer.blockPainter.hillshadeEnabled, (v) => { this.app.renderer.blockPainter.hillshadeEnabled = v; this.app.renderer.rebuildFromChunks(this.app.chunkManager.getAllChunks()); });
        this._bindToggle(this.dom.checkContours, () => this.app.renderer.blockPainter.contourEnabled, (v) => { this.app.renderer.blockPainter.contourEnabled = v; this.app.renderer.rebuildFromChunks(this.app.chunkManager.getAllChunks()); });
        this._bindToggle(this.dom.checkWaterDepth, () => this.app.renderer.blockPainter.waterDepthEnabled, (v) => { this.app.renderer.blockPainter.waterDepthEnabled = v; this.app.renderer.rebuildFromChunks(this.app.chunkManager.getAllChunks()); });
        this.dom.btnJumpCoords?.addEventListener('click', () => {
            const x = parseFloat(this.dom.inputX?.value);
            const z = parseFloat(this.dom.inputZ?.value);
            const scale = parseFloat(this.dom.inputScale?.value);
            this.stopFollow();
            if(Number.isFinite(scale)) this.app.renderer.viewport.setScale(scale);
            if(Number.isFinite(x) && Number.isFinite(z)) this.app.renderer.viewport.moveTo(x, z);
        });
        this.dom.btnSettingsReset?.addEventListener('click', () => {
            this.stopFollow();
            this.app.renderer.viewport.reset();
        });
        this.dom.btnReconnect?.addEventListener('click', () => {
            const val = this.dom.connectionInput?.value?.trim();
            this.app.network.connect(val && val !== 'auto' ? val : null);
        });
        this.dom.btnOpenAuth?.addEventListener('click', () => this.openAuthModal());
    }

    _setupAuthModal(){
        this.dom.authModalClose?.addEventListener('click', () => this.closeAuthModal());
        this.dom.authTokenSubmit?.addEventListener('click', () => this._submitAuthToken());
        this.dom.authTokenInput?.addEventListener('keydown', (e) => {
            if(e.key === 'Enter') this._submitAuthToken();
        });
        this.dom.authTokenClear?.addEventListener('click', () => {
            if(this.dom.authTokenInput) this.dom.authTokenInput.value = '';
            this.app.network.setToken('');
            this.closeAuthModal();
            this.app.network.connect(this.app.network.manualUrl);
        });
    }

    _setupMobileDrawer(){
        const openDrawer = () => {
            this.dom.sidebarPanel?.classList.remove('hidden');
            this.dom.sidebarPanel?.classList.add('flex');
            this.dom.mobileBackdrop?.classList.remove('hidden');
        };
        const closeDrawer = () => {
            this.dom.sidebarPanel?.classList.add('hidden');
            this.dom.sidebarPanel?.classList.remove('flex');
            this.dom.mobileBackdrop?.classList.add('hidden');
        };
        this.dom.mobileMenuBtn?.addEventListener('click', openDrawer);
        this.dom.mobileCloseBtn?.addEventListener('click', closeDrawer);
        this.dom.mobileBackdrop?.addEventListener('click', closeDrawer);
    }

    _submitAuthToken(){
        const val = this.dom.authTokenInput?.value?.trim() || '';
        this.dom.authModalError?.classList.add('hidden');
        this.app.network.submitToken(val);
    }

    openAuthModal(message = ''){
        if(!this.dom.authModal) return;
        if(message && this.dom.authModalDesc) this.dom.authModalDesc.textContent = message;
        this.dom.authModalError?.classList.add('hidden');
        this.dom.authModal.classList.remove('hidden');
        this.dom.authModal.classList.add('flex');
        this.dom.authTokenInput?.focus();
    }

    closeAuthModal(){
        if(!this.dom.authModal) return;
        this.dom.authModal.classList.add('hidden');
        this.dom.authModal.classList.remove('flex');
    }

    showAuthError(msg){
        if(!this.dom.authModalError) return;
        this.dom.authModalError.textContent = msg;
        this.dom.authModalError.classList.remove('hidden');
    }

    setConnectionStatus(state){
        if(!this.dom.wsDot || !this.dom.wsText) return;
        if(state === 'online'){
            this.dom.wsDot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]';
            this.dom.wsText.textContent = 'Online';
        }else if(state === 'connecting'){
            this.dom.wsDot.className = 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse';
            this.dom.wsText.textContent = 'Connecting';
        }else{
            this.dom.wsDot.className = 'w-2.5 h-2.5 rounded-full bg-rose-500';
            this.dom.wsText.textContent = 'Offline';
        }
    }

    setServerStatus(connected, name){
        if(this.dom.serverBadge){
            this.dom.serverBadge.textContent = connected ? `Server: ${name || 'Online'}` : 'Server: Waiting';
            this.dom.serverBadge.className = connected ? 'hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/40' : 'hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-slate-800 text-slate-400 border border-slate-700';
        }
        if(this.dom.statsServerName) this.dom.statsServerName.textContent = connected ? (name || 'Connected') : 'Disconnected';
    }

    setRole(role, adminAuthRequired){
        const isAdmin = role === 'admin';
        if(this.dom.btnAuthRole){
            this.dom.btnAuthRole.textContent = isAdmin ? 'Admin' : (adminAuthRequired ? 'Viewer 🔒' : 'Viewer');
            this.dom.btnAuthRole.className = isAdmin ? 'px-2 py-1 text-xs rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40' : 'px-2 py-1 text-xs rounded-md bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/40';
        }
        if(this.dom.statsRole) this.dom.statsRole.textContent = role;
        if(this.dom.consoleInput){
            this.dom.consoleInput.disabled = !isAdmin;
            this.dom.consoleInput.placeholder = isAdmin ? 'Ketik command server (↑/↓ riwayat)...' : 'Mode Viewer (read-only) — klik Viewer 🔒 untuk membuka Admin';
        }
        if(this.dom.btnSend) this.dom.btnSend.disabled = !isAdmin;
        this.renderPlayers();
    }

    setWorlds(worlds, activeWorld){
        if(!this.dom.worldSelect) return;
        const list = (Array.isArray(worlds) && worlds.length > 0) ? worlds : [activeWorld || 'world'];
        const sig = list.join('|');
        if(this.dom.worldSelect.dataset.sig !== sig){
            this.dom.worldSelect.dataset.sig = sig;
            this.dom.worldSelect.innerHTML = '';
            for(const w of list){
                const opt = document.createElement('option');
                opt.value = w;
                opt.textContent = w;
                this.dom.worldSelect.appendChild(opt);
            }
        }
        if(activeWorld && list.includes(activeWorld)) this.dom.worldSelect.value = activeWorld;
        if(this.dom.statsActiveWorld) this.dom.statsActiveWorld.textContent = activeWorld || list[0];
    }

    setActiveWorld(worldName){
        if(this.dom.worldSelect && worldName) this.dom.worldSelect.value = worldName;
        if(this.dom.statsActiveWorld) this.dom.statsActiveWorld.textContent = worldName || 'world';
        this.renderPlayers();
    }

    followPlayer(eid){
        const p = this.app.entityManager.getPlayer(eid);
        if(!p) return;
        if(p.world && p.world !== this.app.chunkManager.getActiveWorld()) this.app.network.selectWorld(p.world);
        this.app.renderer.setFollowPlayer(eid);
        if(p.position) this.app.renderer.viewport.moveTo(p.position.x, p.position.z, p.position.y ?? 64);
        if(this.dom.btnFollowStop){
            this.dom.btnFollowStop.textContent = `Tracking: ${p.name} ✕`;
            this.dom.btnFollowStop.classList.remove('hidden');
        }
        this.renderPlayers();
    }

    stopFollow(){
        this.app.renderer.setFollowPlayer(null);
        this.dom.btnFollowStop?.classList.add('hidden');
        this.renderPlayers();
    }

    renderPlayers(){
        const listEl = this.dom.playersList;
        if(!listEl) return;
        const query = (this.dom.playerSearch?.value || '').trim().toLowerCase();
        const players = this.app.entityManager.getAllPlayers().filter((p) => !query || p.name.toLowerCase().includes(query));
        if(this.dom.tabPlayersBadge) this.dom.tabPlayersBadge.textContent = String(this.app.entityManager.players.size);
        listEl.innerHTML = '';
        if(players.length === 0){
            this.dom.playersEmpty?.classList.remove('hidden');
            return;
        }
        this.dom.playersEmpty?.classList.add('hidden');
        const isAdmin = this.app.network?.role === 'admin';
        const followId = this.app.renderer.followPlayerEid;
        for(const p of players){
            const card = document.createElement('div');
            const isTracked = followId === p.eid;
            card.className = isTracked ? 'p-2.5 rounded-lg bg-sky-950/50 border border-sky-500/50 space-y-2' : 'p-2.5 rounded-lg bg-slate-900/80 border border-slate-700/70 space-y-2';
            const top = document.createElement('div');
            top.className = 'flex items-center gap-2.5';
            if(p.faceUrl){
                const img = document.createElement('img');
                img.src = p.faceUrl;
                img.alt = p.name;
                img.className = 'w-8 h-8 rounded border border-slate-600 pixelated shrink-0';
                top.appendChild(img);
            }else{
                const avatar = document.createElement('div');
                avatar.className = 'w-8 h-8 rounded bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center text-xs font-bold text-indigo-300 shrink-0';
                avatar.textContent = (p.name || '?').slice(0, 2).toUpperCase();
                top.appendChild(avatar);
            }
            const meta = document.createElement('div');
            meta.className = 'min-w-0 flex-1';
            const nameRow = document.createElement('div');
            nameRow.className = 'flex items-center justify-between gap-1';
            const nameEl = document.createElement('span');
            nameEl.className = 'text-xs font-semibold text-white truncate';
            nameEl.textContent = p.name;
            nameRow.appendChild(nameEl);
            if(p.world){
                const worldEl = document.createElement('span');
                worldEl.className = 'text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono shrink-0';
                worldEl.textContent = p.world;
                nameRow.appendChild(worldEl);
            }
            const posEl = document.createElement('div');
            posEl.className = 'text-[11px] font-mono text-slate-400';
            posEl.dataset.playerPos = String(p.eid);
            posEl.textContent = `X:${Math.round(p.position.x)} Y:${Math.round(p.position.y ?? 0)} Z:${Math.round(p.position.z)}`;
            meta.appendChild(nameRow);
            meta.appendChild(posEl);
            top.appendChild(meta);
            card.appendChild(top);
            const actions = document.createElement('div');
            actions.className = 'flex items-center gap-1.5';
            const btnCenter = document.createElement('button');
            btnCenter.className = 'flex-1 py-1 text-[11px] rounded bg-slate-800 hover:bg-slate-700 text-slate-200';
            btnCenter.textContent = 'Center';
            btnCenter.addEventListener('click', () => {
                if(p.world && p.world !== this.app.chunkManager.getActiveWorld()) this.app.network.selectWorld(p.world);
                this.app.renderer.viewport.moveTo(p.position.x, p.position.z, p.position.y ?? 64);
            });
            const btnFollow = document.createElement('button');
            btnFollow.className = isTracked ? 'flex-1 py-1 text-[11px] rounded bg-sky-600 hover:bg-sky-500 text-white font-medium' : 'flex-1 py-1 text-[11px] rounded bg-indigo-600/80 hover:bg-indigo-600 text-white';
            btnFollow.textContent = isTracked ? 'Unfollow' : 'Follow';
            btnFollow.addEventListener('click', () => isTracked ? this.stopFollow() : this.followPlayer(p.eid));
            actions.appendChild(btnCenter);
            actions.appendChild(btnFollow);
            if(isAdmin){
                const btnKick = document.createElement('button');
                btnKick.className = 'px-2 py-1 text-[11px] rounded bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/30';
                btnKick.textContent = 'Kick';
                btnKick.addEventListener('click', () => {
                    this.log(`> kick "${p.name}"`, 'cmd', 'cmd');
                    this.app.network.sendConsoleCommand(`kick "${p.name}"`);
                });
                actions.appendChild(btnKick);
            }
            card.appendChild(actions);
            listEl.appendChild(card);
        }
    }

    updateServerInfo(info){
        if(!info || typeof info !== 'object') return;
        this.serverInfo = info;
        const tps = Number(info.tps ?? info.TPS ?? info.ticksPerSecond);
        if(Number.isFinite(tps)){
            this.tpsSamples.push(Math.max(0, Math.min(20, tps)));
            if(this.tpsSamples.length > MAX_TPS_SAMPLES) this.tpsSamples.shift();
            if(this.dom.statsTps){
                this.dom.statsTps.textContent = tps.toFixed(1);
                this.dom.statsTps.className = tps >= 18 ? 'stat-val text-emerald-400' : (tps >= 14 ? 'stat-val text-amber-400' : 'stat-val text-rose-400');
            }
            this._renderSparkline();
        }
        if(this.dom.statsMemory){
            const mem = info.memory ?? info.ram ?? info.memoryUsage;
            if(typeof mem === 'number') this.dom.statsMemory.textContent = `${mem.toFixed(1)} MB`;
            else if(typeof mem === 'string' && mem) this.dom.statsMemory.textContent = mem;
        }
        if(this.dom.statsViewers && info.viewers !== undefined) this.dom.statsViewers.textContent = String(info.viewers);
        if(this.dom.statsTotalChunks && info.cachedChunks !== undefined) this.dom.statsTotalChunks.textContent = String(info.cachedChunks);
    }

    _renderSparkline(){
        if(!this.dom.tpsPath || this.tpsSamples.length === 0) return;
        const w = 260;
        const h = 64;
        const step = this.tpsSamples.length > 1 ? w / (this.tpsSamples.length - 1) : w;
        const pts = this.tpsSamples.map((v, i) => `${(i * step).toFixed(1)},${(h - ((v / 20) * (h - 8)) - 4).toFixed(1)}`).join(' ');
        this.dom.tpsPath.setAttribute('points', pts);
        if(this.dom.statsTpsRange){
            const min = Math.min(...this.tpsSamples).toFixed(1);
            const max = Math.max(...this.tpsSamples).toFixed(1);
            this.dom.statsTpsRange.textContent = `${min} - ${max}`;
        }
    }

    updateStats(fps){
        if(this.dom.statsFps) this.dom.statsFps.textContent = String(fps);
        if(this.dom.statsPlayers) this.dom.statsPlayers.textContent = String(this.app.entityManager.players.size);
        if(this.dom.statsEntities) this.dom.statsEntities.textContent = String(this.app.entityManager.entities.size);
        if(this.dom.statsChunks){
            const activeCount = this.app.network?.tileEngine ? this.app.network.worldChunkCount : this.app.chunkManager.getCount();
            this.dom.statsChunks.textContent = String(activeCount);
        }
        if(this.dom.statsTotalChunks && this.serverInfo.cachedChunks === undefined) this.dom.statsTotalChunks.textContent = String(this.app.chunkManager.getTotalCount());
        if(this.dom.statsBuffers) this.dom.statsBuffers.textContent = `${this.app.renderer.getBufferCount()} / ${this.app.renderer.chunkRenderQueue.length}`;
        const vp = this.app.renderer.viewport;
        const center = vp.canvasToWorld(vp.width / 2, vp.height / 2);
        if(document.activeElement !== this.dom.inputX && this.dom.inputX) this.dom.inputX.value = String(center.x);
        if(document.activeElement !== this.dom.inputZ && this.dom.inputZ) this.dom.inputZ.value = String(center.z);
        if(document.activeElement !== this.dom.inputScale && this.dom.inputScale) this.dom.inputScale.value = vp.scale.toFixed(2);
        if(this.activeTab === 'players'){
            for(const p of this.app.entityManager.players.values()){
                const el = this.dom.playersList?.querySelector(`[data-player-pos="${p.eid}"]`);
                if(el) el.textContent = `X:${Math.round(p.position.x)} Y:${Math.round(p.position.y ?? 0)} Z:${Math.round(p.position.z)}`;
            }
        }
    }

    log(msg, type = 'info', category = 'server', ts = null){
        if(!this.dom.logOutput) return;
        const out = this.dom.logOutput;
        const nearBottom = (out.scrollHeight - out.scrollTop - out.clientHeight) < 36;
        const timeStr = new Date(ts || Date.now()).toLocaleTimeString('id-ID');
        const el = document.createElement('div');
        el.className = 'log-line';
        el.dataset.category = category;
        if(this.logFilter !== 'all' && this.logFilter !== category) el.classList.add('hidden');
        const tsSpan = document.createElement('span');
        tsSpan.className = 'text-slate-500 mr-1.5';
        tsSpan.textContent = `[${timeStr}]`;
        el.appendChild(tsSpan);
        const bodySpan = this._formatMinecraftText(String(msg), type);
        el.appendChild(bodySpan);
        out.appendChild(el);
        while(out.children.length > MAX_LOGS) out.removeChild(out.firstChild);
        if(nearBottom) out.scrollTop = out.scrollHeight;
    }

    _formatMinecraftText(text, fallbackType){
        const wrapper = document.createElement('span');
        const baseColor = fallbackType === 'error' ? '#f87171' : (fallbackType === 'success' ? '#4ade80' : (fallbackType === 'cmd' ? '#22d3ee' : (fallbackType === 'chat' ? '#fde047' : '#cbd5e1')));
        if(!text.includes('§')){
            wrapper.style.color = baseColor;
            wrapper.textContent = text;
            return wrapper;
        }
        const parts = text.split(/(§[0-9a-fk-or])/gi);
        let color = baseColor;
        let bold = false;
        let italic = false;
        for(const part of parts){
            if(part.length === 2 && part[0] === '§'){
                const code = part[1].toLowerCase();
                if(MC_COLORS[code]) color = MC_COLORS[code];
                else if(code === 'l') bold = true;
                else if(code === 'o') italic = true;
                else if(code === 'r'){ color = baseColor; bold = false; italic = false; }
                continue;
            }
            if(!part) continue;
            const seg = document.createElement('span');
            seg.style.color = color;
            if(bold) seg.style.fontWeight = '700';
            if(italic) seg.style.fontStyle = 'italic';
            seg.textContent = part;
            wrapper.appendChild(seg);
        }
        return wrapper;
    }

    _applyLogFilter(){
        if(!this.dom.logOutput) return;
        for(const child of this.dom.logOutput.children){
            const match = this.logFilter === 'all' || child.dataset.category === this.logFilter;
            child.classList.toggle('hidden', !match);
        }
    }

    _handleConsoleSend(){
        const input = this.dom.consoleInput;
        if(!input || input.disabled) return;
        const txt = input.value.trim();
        if(!txt) return;
        this.cmdHistory.push(txt);
        if(this.cmdHistory.length > MAX_HISTORY) this.cmdHistory.shift();
        this.cmdHistoryIdx = -1;
        this.log(`> ${txt}`, 'cmd', 'cmd');
        this.app.network?.sendConsoleCommand(txt);
        input.value = '';
    }

    _bindToggle(element, getter, setter){
        if(!element) return;
        element.checked = Boolean(getter());
        element.addEventListener('change', (e) => setter(e.target.checked));
    }
}
