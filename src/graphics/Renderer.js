import { Viewport } from './Viewport.js';

export const RenderSettings = {
    BLOCK_RESOLUTION: 1,
    CHUNK_SIZE: 16,
    CHUNKS_IN_BUFFER: 16,
    CHUNK_RENDER_RATE: 24,
};

export class Renderer{

    constructor(canvas, blockPainter, assetManager){
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d', { alpha: false });
        this.blockPainter = blockPainter;
        this.assets = assetManager;
        this.viewport = new Viewport(canvas.width || 1, canvas.height || 1);
        this.buffers = new Map();
        this.chunkRenderQueue = [];
        this.showGrid = true;
        this.showOutlines = false;
        this.showAxis = true;
        this.showPlayers = true;
        this.showCrosshair = true;
        this.showCoords = true;
        this.hoverScreen = null;
        this.hoverInfo = null;
        this.followPlayerEid = null;
        this.activeWorld = 'world';
        this.BUFFER_PIXEL_SIZE = RenderSettings.CHUNKS_IN_BUFFER * RenderSettings.CHUNK_SIZE * RenderSettings.BLOCK_RESOLUTION;
    }

    resize(w, h){
        const safeW = Math.max(1, Math.floor(w));
        const safeH = Math.max(1, Math.floor(h));
        this.canvas.width = safeW;
        this.canvas.height = safeH;
        this.viewport.resize(safeW, safeH);
    }

    setActiveWorld(worldName){
        this.activeWorld = worldName || 'world';
    }

    setFollowPlayer(eid){
        this.followPlayerEid = eid ?? null;
    }

    setHover(screenX, screenY, info){
        this.hoverScreen = (screenX !== null && screenY !== null) ? { x: screenX, y: screenY } : null;
        this.hoverInfo = info || null;
    }

    clearBuffers(){
        this.buffers.clear();
        this.chunkRenderQueue = [];
    }

    rebuildFromChunks(chunks){
        this.clearBuffers();
        if(!Array.isArray(chunks)) return;
        for(let i = 0; i < chunks.length; i++) this.chunkRenderQueue.push(chunks[i]);
    }

    queueChunk(chunk){
        if(chunk) this.chunkRenderQueue.push(chunk);
    }

    render(fps, players){
        if(this.followPlayerEid !== null && Array.isArray(players)){
            const target = players.find((p) => p.eid === this.followPlayerEid);
            if(target?.position) this.viewport.moveTo(target.position.x, target.position.z);
        }
        this.ctx.fillStyle = '#0f172a';
        this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        this._processChunkQueue();
        this._renderBuffers();
        if(this.showGrid) this._renderGrid();
        if(this.showOutlines) this._renderBufferOutlines();
        if(this.showAxis) this._renderAxis();
        if(this.showPlayers) this._renderPlayers(players);
        if(this.showCrosshair) this._renderCrosshair();
        this._renderHUD(fps);
        if(this.showCoords && this.hoverInfo) this._renderHoverTooltip();
    }

    _getBuffer(bufferX, bufferY){
        const key = `${bufferX}:${bufferY}`;
        if(!this.buffers.has(key)){
            const buff = document.createElement('canvas');
            buff.width = this.BUFFER_PIXEL_SIZE;
            buff.height = this.BUFFER_PIXEL_SIZE;
            const ctx = buff.getContext('2d');
            const imageData = ctx.createImageData(this.BUFFER_PIXEL_SIZE, this.BUFFER_PIXEL_SIZE);
            this.buffers.set(key, { canvas: buff, ctx, imageData, dirty: false, x: bufferX, y: bufferY });
        }
        return this.buffers.get(key);
    }

    _processChunkQueue(){
        if(this.chunkRenderQueue.length === 0) return;
        const count = Math.min(RenderSettings.CHUNK_RENDER_RATE, this.chunkRenderQueue.length);
        const batch = this.chunkRenderQueue.splice(0, count);
        const bRes = RenderSettings.BLOCK_RESOLUTION;
        const cInBuf = RenderSettings.CHUNKS_IN_BUFFER;
        const touched = new Set();
        for(let i = 0; i < batch.length; i++){
            const chunk = batch[i];
            if(!chunk || chunk.x === undefined || chunk.z === undefined) continue;
            const bI = Math.floor(chunk.x / cInBuf);
            const bJ = Math.floor(chunk.z / cInBuf);
            const buffer = this._getBuffer(bI, bJ);
            const relX = chunk.x - (bI * cInBuf);
            const relZ = chunk.z - (bJ * cInBuf);
            this.blockPainter.paintChunkToImageData(buffer.imageData.data, this.BUFFER_PIXEL_SIZE, relX * 16 * bRes, relZ * 16 * bRes, chunk, bRes);
            buffer.dirty = true;
            touched.add(buffer);
        }
        for(const buffer of touched){
            buffer.ctx.putImageData(buffer.imageData, 0, 0);
            buffer.dirty = false;
        }
    }

    _renderBuffers(){
        this.ctx.imageSmoothingEnabled = false;
        const totalOffX = this.viewport.offsetX + this.viewport.tempOffsetX;
        const totalOffY = this.viewport.offsetY + this.viewport.tempOffsetY;
        const screenSize = this.BUFFER_PIXEL_SIZE * this.viewport.scale;
        for(const buffer of this.buffers.values()){
            const screenX = (buffer.x * screenSize) + totalOffX;
            const screenY = (buffer.y * screenSize) + totalOffY;
            if(this.viewport.isVisible(screenX, screenY, screenSize, screenSize)){
                this.ctx.drawImage(buffer.canvas, screenX, screenY, screenSize, screenSize);
            }
        }
    }

    _renderGrid(){
        const chunkSizeScreen = RenderSettings.CHUNK_SIZE * RenderSettings.BLOCK_RESOLUTION * this.viewport.scale;
        if(chunkSizeScreen < 8) return;
        const rawX = (this.viewport.offsetX + this.viewport.tempOffsetX) % chunkSizeScreen;
        const rawY = (this.viewport.offsetY + this.viewport.tempOffsetY) % chunkSizeScreen;
        const offsetX = rawX < 0 ? rawX + chunkSizeScreen : rawX;
        const offsetY = rawY < 0 ? rawY + chunkSizeScreen : rawY;
        this.ctx.beginPath();
        this.ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
        this.ctx.lineWidth = 1;
        for(let x = offsetX; x < this.canvas.width; x += chunkSizeScreen){
            this.ctx.moveTo(x, 0);
            this.ctx.lineTo(x, this.canvas.height);
        }
        for(let y = offsetY; y < this.canvas.height; y += chunkSizeScreen){
            this.ctx.moveTo(0, y);
            this.ctx.lineTo(this.canvas.width, y);
        }
        this.ctx.stroke();
    }

    _renderAxis(){
        const cx = this.viewport.offsetX + this.viewport.tempOffsetX;
        const cy = this.viewport.offsetY + this.viewport.tempOffsetY;
        this.ctx.lineWidth = 1.5;
        this.ctx.beginPath();
        this.ctx.strokeStyle = 'rgba(59, 130, 246, 0.65)';
        this.ctx.moveTo(0, cy);
        this.ctx.lineTo(this.canvas.width, cy);
        this.ctx.stroke();
        this.ctx.beginPath();
        this.ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
        this.ctx.moveTo(cx, 0);
        this.ctx.lineTo(cx, this.canvas.height);
        this.ctx.stroke();
    }

    _renderPlayers(players){
        if(!Array.isArray(players) || players.length === 0) return;
        const icon = this.assets.get('map_icons');
        for(let i = 0; i < players.length; i++){
            const player = players[i];
            if(!player?.position) continue;
            const [px, py] = this.viewport.worldToCanvas(player.position.x, player.position.z);
            if(!this.viewport.isVisible(px - 40, py - 40, 80, 80)) continue;
            const isFollowed = this.followPlayerEid === player.eid;
            if(player.position.yaw !== undefined){
                const angle = (player.position.yaw - 180) * (Math.PI / 180);
                this.ctx.save();
                this.ctx.translate(px, py);
                this.ctx.rotate(angle);
                this.ctx.fillStyle = isFollowed ? '#38bdf8' : '#f59e0b';
                this.ctx.beginPath();
                this.ctx.moveTo(0, -18);
                this.ctx.lineTo(6, -10);
                this.ctx.lineTo(-6, -10);
                this.ctx.closePath();
                this.ctx.fill();
                this.ctx.restore();
            }
            const faceReady = player.faceCanvas && (player.faceCanvas.tagName !== 'IMG' || (player.faceCanvas.complete && player.faceCanvas.naturalWidth > 0));
            if(faceReady){
                const size = isFollowed ? 22 : 18;
                const half = size / 2;
                this.ctx.save();
                this.ctx.imageSmoothingEnabled = false;
                this.ctx.fillStyle = isFollowed ? '#38bdf8' : '#0f172a';
                this.ctx.fillRect(px - half - 2, py - half - 2, size + 4, size + 4);
                this.ctx.drawImage(player.faceCanvas, px - half, py - half, size, size);
                this.ctx.restore();
            }else if(icon){
                this.ctx.save();
                this.ctx.translate(px, py);
                if(player.position.yaw !== undefined) this.ctx.rotate((player.position.yaw - 180) * (Math.PI / 180));
                this.ctx.drawImage(icon, 0, 0, 16, 16, -12, -12, 24, 24);
                this.ctx.restore();
            }else{
                this.ctx.fillStyle = isFollowed ? '#38bdf8' : '#ef4444';
                this.ctx.beginPath();
                this.ctx.arc(px, py, 6, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.strokeStyle = '#ffffff';
                this.ctx.lineWidth = 1.5;
                this.ctx.stroke();
            }
            const label = player.name || 'Player';
            this.ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
            const tw = this.ctx.measureText(label).width;
            const bx = px - (tw / 2) - 5;
            const by = py - 32;
            this.ctx.fillStyle = isFollowed ? 'rgba(14, 116, 144, 0.9)' : 'rgba(15, 23, 42, 0.82)';
            this.ctx.fillRect(bx, by, tw + 10, 16);
            this.ctx.fillStyle = '#f8fafc';
            this.ctx.textAlign = 'center';
            this.ctx.fillText(label, px, by + 12);
        }
    }

    _renderCrosshair(){
        const cx = this.canvas.width / 2;
        const cy = this.canvas.height / 2;
        this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        this.ctx.lineWidth = 1;
        this.ctx.beginPath();
        this.ctx.moveTo(cx - 6, cy);
        this.ctx.lineTo(cx + 6, cy);
        this.ctx.moveTo(cx, cy - 6);
        this.ctx.lineTo(cx, cy + 6);
        this.ctx.stroke();
    }

    _renderBufferOutlines(){
        this.ctx.strokeStyle = 'rgba(34, 197, 94, 0.75)';
        this.ctx.lineWidth = 1.5;
        const totalOffX = this.viewport.offsetX + this.viewport.tempOffsetX;
        const totalOffY = this.viewport.offsetY + this.viewport.tempOffsetY;
        const size = this.BUFFER_PIXEL_SIZE * this.viewport.scale;
        for(const buffer of this.buffers.values()){
            const screenX = (buffer.x * size) + totalOffX;
            const screenY = (buffer.y * size) + totalOffY;
            if(this.viewport.isVisible(screenX, screenY, size, size)) this.ctx.strokeRect(screenX, screenY, size, size);
        }
    }

    _renderHUD(fps){
        const zoomPct = Math.round((this.viewport.scale / this.viewport.defaultScale) * 100);
        const queued = this.chunkRenderQueue.length;
        const text = `${this.activeWorld} | ${fps} FPS | ${zoomPct}%${queued > 0 ? ` | Q:${queued}` : ''}`;
        this.ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
        const w = this.ctx.measureText(text).width + 16;
        this.ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        this.ctx.fillRect(10, 10, w, 24);
        this.ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(10, 10, w, 24);
        this.ctx.fillStyle = '#e2e8f0';
        this.ctx.textAlign = 'left';
        this.ctx.fillText(text, 18, 26);
    }

    _renderHoverTooltip(){
        const h = this.hoverInfo;
        const yText = h.y !== null && h.y !== undefined ? ` Y:${h.y}` : '';
        const blockText = h.block ? ` | ${h.block}` : '';
        const text = `X:${h.x}${yText} Z:${h.z} (C ${h.chunkX},${h.chunkZ})${blockText}`;
        this.ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
        const w = this.ctx.measureText(text).width + 16;
        const y = this.canvas.height - 34;
        this.ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        this.ctx.fillRect(10, y, w, 24);
        this.ctx.strokeStyle = 'rgba(99, 102, 241, 0.5)';
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(10, y, w, 24);
        this.ctx.fillStyle = '#f8fafc';
        this.ctx.textAlign = 'left';
        this.ctx.fillText(text, 18, y + 16);
    }
}
