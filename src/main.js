import './style.css';

import { Renderer } from './graphics/Renderer.js';
import { BlockPainter } from './graphics/BlockPainter.js';
import { ChunkManager } from './managers/ChunkManager.js';
import { AssetManager } from './managers/AssetManager.js';
import { Network } from './core/Network.js';
import { UIManager } from './ui/UIManager.js';
import { EntityManager } from './managers/EntityManager.js';
import { MathUtils } from './utils/MathUtils.js';

const app = {
    renderer: null,
    chunkManager: null,
    entityManager: null,
    assetManager: null,
    network: null,
    ui: null,
    isRunning: false,
    lastTime: 0,
    lastStatsTime: 0,
    fps: 0,
};

async function init(){
    console.log('[Supervisor] Starting Dashboard...');
    const container = document.getElementById('canvas-container');
    if(!container) throw new Error('Canvas container not found!');
    const canvas = document.createElement('canvas');
    canvas.id = 'map-canvas';
    container.appendChild(canvas);
    app.chunkManager = new ChunkManager();
    app.entityManager = new EntityManager();
    app.assetManager = new AssetManager();
    const blockPainter = new BlockPainter();
    app.renderer = new Renderer(canvas, blockPainter, app.assetManager);
    app.ui = new UIManager(app);
    app.ui.setup();
    app.network = new Network(app);
    setupInputs(canvas);
    setupResize(container);
    await Promise.all([
        app.assetManager.loadImage('map_icons', '/assets/map_icons.png'),
        app.assetManager.loadFont('Minecraft', '/assets/minecraft_font.otf')
    ]);
    app.network.connect();
    app.isRunning = true;
    app.lastTime = performance.now();
    requestAnimationFrame(gameLoop);
    console.log('[Supervisor] Ready.');
}

function gameLoop(timestamp){
    if(!app.isRunning) return;
    const delta = Math.max(1, timestamp - app.lastTime);
    app.lastTime = timestamp;
    app.fps = Math.round(1000 / delta);
    const activeWorld = app.chunkManager.getActiveWorld();
    const players = app.entityManager.getPlayersByWorld(activeWorld);
    app.renderer.render(app.fps, players);
    if(timestamp - app.lastStatsTime >= 250){
        app.lastStatsTime = timestamp;
        app.ui.updateStats(app.fps);
    }
    requestAnimationFrame(gameLoop);
}

let hoverFetchTimer = null;
let lastHoverKey = '';

function updateHoverFromEvent(canvas, e){
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const vp = app.renderer.viewport;
    const worldPos = vp.canvasToWorld(sx, sy);
    const cell = vp.mode === 'iso' ? null : app.chunkManager.getCellAt(worldPos.x, worldPos.z);
    const block = cell ? app.renderer.blockPainter.getBlockName(cell.id) : null;
    app.renderer.setHover(sx, sy, { x: worldPos.x, z: worldPos.z, y: cell ? cell.y : null, chunkX: Math.floor(worldPos.x / 16), chunkZ: Math.floor(worldPos.z / 16), block });
    if(!cell && app.renderer.tileEngine && app.network?.isConnected){
        const world = app.chunkManager.getActiveWorld();
        const isIso = vp.mode === 'iso';
        const plane = isIso ? vp.canvasToPlane(sx, sy) : null;
        const key = isIso ? `${world}:iso:${vp.rotation}:${Math.round(plane.px)}:${Math.round(plane.py)}` : `${world}:${worldPos.x}:${worldPos.z}`;
        if(key !== lastHoverKey){
            lastHoverKey = key;
            clearTimeout(hoverFetchTimer);
            hoverFetchTimer = setTimeout(() => {
                const url = isIso ? `/api/block?world=${encodeURIComponent(world)}&mode=iso&rot=${vp.rotation & 3}&ix=${plane.px.toFixed(1)}&iy=${plane.py.toFixed(1)}` : `/api/block?world=${encodeURIComponent(world)}&x=${worldPos.x}&z=${worldPos.z}`;
                fetch(url, { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((data) => {
                    if(data?.found && lastHoverKey === key) app.renderer.setHover(sx, sy, { x: data.x, z: data.z, y: data.y, chunkX: data.chunkX, chunkZ: data.chunkZ, block: data.block });
                }).catch(() => {});
            }, 85);
        }
    }
}

function setupInputs(canvas){
    const viewport = app.renderer.viewport;
    canvas.style.touchAction = 'none';
    const pointers = new Map();
    let isPanning = false;
    let lastPan = { x: 0, y: 0 };
    let downPos = { x: 0, y: 0 };
    let movedDuringTouch = false;
    let isPinching = false;
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    function getTwoPointers(){
        const arr = Array.from(pointers.values());
        return [arr[0], arr[1]];
    }
    canvas.addEventListener('pointerdown', (e) => {
        canvas.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if(pointers.size === 1){
            isPanning = true;
            isPinching = false;
            lastPan = { x: e.clientX, y: e.clientY };
            downPos = { x: e.clientX, y: e.clientY };
            movedDuringTouch = false;
        }else if(pointers.size === 2){
            isPinching = true;
            isPanning = false;
            const [a, b] = getTwoPointers();
            pinchStartDist = MathUtils.dist(a.x, a.y, b.x, b.y);
            pinchStartScale = viewport.scale;
        }
        e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('pointermove', (e) => {
        if(pointers.has(e.pointerId)){
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if(isPinching && pointers.size === 2){
                const [a, b] = getTwoPointers();
                const d = MathUtils.dist(a.x, a.y, b.x, b.y);
                if(pinchStartDist > 0){
                    const rect = canvas.getBoundingClientRect();
                    const midX = ((a.x + b.x) / 2) - rect.left;
                    const midY = ((a.y + b.y) / 2) - rect.top;
                    viewport.zoomAt(pinchStartScale * (d / pinchStartDist), midX, midY);
                }
            }else if(isPanning && pointers.size === 1){
                const dx = e.clientX - lastPan.x;
                const dy = e.clientY - lastPan.y;
                if(MathUtils.dist(downPos.x, downPos.y, e.clientX, e.clientY) > 6) movedDuringTouch = true;
                if((Math.abs(dx) > 1 || Math.abs(dy) > 1) && app.renderer.followPlayerEid !== null) app.ui.stopFollow();
                viewport.setOffsets(viewport.offsetX + dx, viewport.offsetY + dy);
                lastPan = { x: e.clientX, y: e.clientY };
            }
            e.preventDefault();
        }
        if(e.pointerType !== 'touch') updateHoverFromEvent(canvas, e);
    }, { passive: false });
    function endPointer(e){
        pointers.delete(e.pointerId);
        if(e.pointerType === 'touch' && pointers.size === 0){
            if(!movedDuringTouch) updateHoverFromEvent(canvas, e);
            else app.renderer.setHover(null, null, null);
        }
        if(pointers.size === 0){
            isPanning = false;
            isPinching = false;
        }else if(pointers.size === 1){
            isPinching = false;
            isPanning = true;
            const only = Array.from(pointers.values())[0];
            lastPan = { x: only.x, y: only.y };
        }
    }
    canvas.addEventListener('pointerup', (e) => { endPointer(e); e.preventDefault(); }, { passive: false });
    canvas.addEventListener('pointercancel', (e) => { endPointer(e); e.preventDefault(); }, { passive: false });
    canvas.addEventListener('pointerleave', () => app.renderer.setHover(null, null, null));
    canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = e.deltaY > 0 ? 0.85 : 1.18;
        viewport.zoomAt(viewport.scale * factor, sx, sy);
        updateHoverFromEvent(canvas, e);
    }, { passive: false });
}

function setupResize(container){
    let initialized = false;
    const resizeObserver = new ResizeObserver((entries) => {
        for(const entry of entries){
            const w = Math.floor(entry.contentRect.width);
            const h = Math.floor(entry.contentRect.height);
            if(w <= 0 || h <= 0) continue;
            const viewport = app.renderer.viewport;
            if(!initialized){
                app.renderer.resize(w, h);
                viewport.reset();
                initialized = true;
            }else{
                const center = viewport.canvasToWorld(viewport.width / 2, viewport.height / 2);
                app.renderer.resize(w, h);
                viewport.moveTo(center.x, center.z);
            }
        }
    });
    resizeObserver.observe(container);
    if(container.clientWidth > 0 && container.clientHeight > 0){
        app.renderer.resize(container.clientWidth, container.clientHeight);
        app.renderer.viewport.reset();
        initialized = true;
    }
}

window.addEventListener('DOMContentLoaded', () => { init(); });
window.Atlas = app;
