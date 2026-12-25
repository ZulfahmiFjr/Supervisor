import { MathUtils } from '../utils/MathUtils.js';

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
    }

    resize(w, h){
        this.width = Math.max(1, w);
        this.height = Math.max(1, h);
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
        const worldX = (screenX - totalOffsetX) / this.scale;
        const worldZ = (screenY - totalOffsetY) / this.scale;
        this.scale = next;
        this.offsetX = screenX - (worldX * this.scale) - this.tempOffsetX;
        this.offsetY = screenY - (worldZ * this.scale) - this.tempOffsetY;
    }

    setOffsets(x, y){
        if(x !== null && Number.isFinite(x)) this.offsetX = x;
        if(y !== null && Number.isFinite(y)) this.offsetY = y;
    }

    moveTo(worldX, worldZ){
        if(!Number.isFinite(worldX) || !Number.isFinite(worldZ)) return;
        const [targetX, targetY] = this.worldToCanvas(worldX, worldZ, true);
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

    canvasToWorld(canvasX, canvasY){
        const totalOffsetX = this.offsetX + this.tempOffsetX;
        const totalOffsetY = this.offsetY + this.tempOffsetY;
        return { x: Math.floor((canvasX - totalOffsetX) / this.scale), z: Math.floor((canvasY - totalOffsetY) / this.scale) };
    }

    worldToCanvas(worldX, worldZ, includeOffset = true){
        let x = worldX * this.scale;
        let y = worldZ * this.scale;
        if(includeOffset){
            x += this.offsetX + this.tempOffsetX;
            y += this.offsetY + this.tempOffsetY;
        }
        return [x, y];
    }

    isVisible(x, y, w, h){
        return (x + w > 0 && x < this.width && y + h > 0 && y < this.height);
    }

    diagonal(){
        const left = this.canvasToWorld(0, 0);
        const right = this.canvasToWorld(this.width, this.height);
        return [Math.abs(right.x - left.x), Math.abs(right.z - left.z)];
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
