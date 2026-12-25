import { MathUtils } from '../utils/MathUtils.js';

export const ISO_BASE_Y = 64;

export class Viewport{

    constructor(width, height){
        this.width = width;
        this.height = height;
        this.defaultScale = 2.5;
        this.scale = this.defaultScale;
        this.scaleMin = 0.25;
        this.scaleMax = 8;
        this.offsetX = width / 2;
        this.offsetY = height / 2;
        this.tempOffsetX = 0;
        this.tempOffsetY = 0;
        this.mode = '25d';
        this.rotation = 0;
    }

    resize(w, h){
        this.width = Math.max(1, w);
        this.height = Math.max(1, h);
    }

    setMode(nextMode, nextRot = this.rotation){
        const validMode = (nextMode === '2d' || nextMode === '25d' || nextMode === 'iso') ? nextMode : '25d';
        const validRot = ((Number(nextRot) || 0) % 4 + 4) % 4;
        if(validMode === this.mode && validRot === this.rotation) return false;
        const center = this.canvasToWorld(this.width / 2, this.height / 2);
        this.mode = validMode;
        this.rotation = validRot;
        this.moveTo(center.x, center.z);
        return true;
    }

    rotWorldToUV(wx, wz){
        const r = this.rotation & 3;
        if(r === 1) return [wz, -wx];
        if(r === 2) return [-wx, -wz];
        if(r === 3) return [-wz, wx];
        return [wx, wz];
    }

    rotUVToWorld(u, v){
        const r = this.rotation & 3;
        if(r === 1) return [-v, u];
        if(r === 2) return [-u, -v];
        if(r === 3) return [v, -u];
        return [u, v];
    }

    worldToPlane(worldX, worldZ, y = ISO_BASE_Y){
        if(this.mode !== 'iso') return [worldX, worldZ];
        const [u, v] = this.rotWorldToUV(worldX, worldZ);
        return [(u - v) * 2, (u + v) - ((y - ISO_BASE_Y) * 2)];
    }

    setScale(val){
        const parsed = parseFloat(val);
        if(!Number.isFinite(parsed)) return;
        this.scale = MathUtils.clamp(parsed, this.scaleMin, this.scaleMax);
    }

    zoomAt(targetScale, screenX, screenY){
        const parsed = parseFloat(targetScale);
        if(!Number.isFinite(parsed)) return;
        const next = MathUtils.clamp(parsed, this.scaleMin, this.scaleMax);
        if(next === this.scale) return;
        const totalOffsetX = this.offsetX + this.tempOffsetX;
        const totalOffsetY = this.offsetY + this.tempOffsetY;
        const px = (screenX - totalOffsetX) / this.scale;
        const py = (screenY - totalOffsetY) / this.scale;
        this.scale = next;
        this.offsetX = screenX - (px * this.scale) - this.tempOffsetX;
        this.offsetY = screenY - (py * this.scale) - this.tempOffsetY;
    }

    setOffsets(x, y){
        if(x !== null && Number.isFinite(x)) this.offsetX = x;
        if(y !== null && Number.isFinite(y)) this.offsetY = y;
    }

    moveTo(worldX, worldZ, y = ISO_BASE_Y){
        if(!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return;
        const [targetX, targetY] = this.worldToCanvas(worldX, worldZ, true, y);
        this.offsetX -= targetX - (this.width / 2);
        this.offsetY -= targetY - (this.height / 2);
    }

    reset(){
        this.scale = this.defaultScale;
        this.offsetX = this.width / 2;
        this.offsetY = this.height / 2;
        this.tempOffsetX = 0;
        this.tempOffsetY = 0;
    }

    canvasToPlane(canvasX, canvasY){
        const totalOffsetX = this.offsetX + this.tempOffsetX;
        const totalOffsetY = this.offsetY + this.tempOffsetY;
        return { px: (canvasX - totalOffsetX) / this.scale, py: (canvasY - totalOffsetY) / this.scale };
    }

    canvasToWorld(canvasX, canvasY, y = ISO_BASE_Y){
        const { px, py } = this.canvasToPlane(canvasX, canvasY);
        if(this.mode !== 'iso') return { x: Math.floor(px), z: Math.floor(py) };
        const d = px / 2;
        const s = py + ((y - ISO_BASE_Y) * 2);
        const u = Math.floor((s + d) / 2);
        const v = Math.floor((s - d) / 2);
        const [wx, wz] = this.rotUVToWorld(u, v);
        return { x: wx, z: wz };
    }

    worldToCanvas(worldX, worldZ, includeOffset = true, y = ISO_BASE_Y){
        const [px, py] = this.worldToPlane(worldX, worldZ, y);
        let x = px * this.scale;
        let yOut = py * this.scale;
        if(includeOffset){
            x += this.offsetX + this.tempOffsetX;
            yOut += this.offsetY + this.tempOffsetY;
        }
        return [x, yOut];
    }

    isVisible(x, y, w, h){
        return (x + w > 0 && x < this.width && y + h > 0 && y < this.height);
    }

    diagonal(){
        const c1 = this.canvasToWorld(0, 0);
        const c2 = this.canvasToWorld(this.width, this.height);
        const c3 = this.canvasToWorld(this.width, 0);
        const c4 = this.canvasToWorld(0, this.height);
        const xs = [c1.x, c2.x, c3.x, c4.x];
        const zs = [c1.z, c2.z, c3.z, c4.z];
        return [Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)];
    }

    diagnol(){
        return this.diagonal();
    }

    toPacket(world = null){
        const center = this.canvasToWorld(this.width / 2, this.height / 2);
        const diag = this.diagonal();
        const maxDiag = Math.max(diag[0], diag[1]);
        const radius = MathUtils.clamp(Math.ceil(maxDiag / 32) + 2, 2, 32);
        return { world, worldX: center.x, worldZ: center.z, radius };
    }
}
