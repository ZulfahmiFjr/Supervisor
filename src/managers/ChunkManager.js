import { MathUtils } from '../utils/MathUtils.js';

export class ChunkManager{

    constructor(){
        this.worlds = new Map();
        this.activeWorld = 'world';
    }

    getHash(x, z){
        return `${x}:${z}`;
    }

    ensureWorld(worldName){
        const name = String(worldName || this.activeWorld || 'world').trim() || 'world';
        if(!this.worlds.has(name)) this.worlds.set(name, new Map());
        return this.worlds.get(name);
    }

    setWorlds(list){
        if(!Array.isArray(list)) return;
        for(const w of list) this.ensureWorld(w);
    }

    setActiveWorld(worldName){
        const name = String(worldName || 'world').trim() || 'world';
        this.activeWorld = name;
        this.ensureWorld(name);
    }

    getActiveWorld(){
        return this.activeWorld;
    }

    getWorlds(){
        return Array.from(this.worlds.keys()).sort();
    }

    addChunk(chunk){
        if(!chunk || chunk.x === undefined || chunk.z === undefined) throw new Error('Invalid chunk data received');
        const worldName = String(chunk.world || this.activeWorld || 'world').trim() || 'world';
        chunk.world = worldName;
        const map = this.ensureWorld(worldName);
        map.set(this.getHash(chunk.x, chunk.z), chunk);
        return chunk;
    }

    getChunk(x, z, worldName = null){
        const map = this.worlds.get(worldName || this.activeWorld);
        return map ? (map.get(this.getHash(x, z)) || null) : null;
    }

    getChunkByWorldPos(worldX, worldZ, worldName = null){
        const cx = Math.floor(worldX / 16);
        const cz = Math.floor(worldZ / 16);
        return this.getChunk(cx, cz, worldName);
    }

    getCellAt(worldX, worldZ, worldName = null){
        const cx = Math.floor(worldX / 16);
        const cz = Math.floor(worldZ / 16);
        const chunk = this.getChunk(cx, cz, worldName);
        if(!chunk) return null;
        const rx = MathUtils.mod(worldX, 16);
        const rz = MathUtils.mod(worldZ, 16);
        if(chunk.ids && chunk.ys && chunk.ds){
            const idx = (rx << 4) | rz;
            return { id: chunk.ids[idx], y: chunk.ys[idx], d: chunk.ds[idx], chunkX: cx, chunkZ: cz };
        }
        if(!chunk.layer) return null;
        const cell = chunk.layer?.[rx]?.[rz];
        if(!cell) return null;
        const id = cell.id !== undefined ? cell.id : Object.values(cell)[0];
        return { id, y: cell.y ?? 0, d: cell.d ?? 0, chunkX: cx, chunkZ: cz };
    }

    getBlockIdAt(worldX, worldZ, worldName = null){
        const cell = this.getCellAt(worldX, worldZ, worldName);
        return cell ? cell.id : null;
    }

    getAllChunks(worldName = null){
        const map = this.worlds.get(worldName || this.activeWorld);
        return map ? Array.from(map.values()) : [];
    }

    getCount(worldName = null){
        const map = this.worlds.get(worldName || this.activeWorld);
        return map ? map.size : 0;
    }

    getTotalCount(){
        let total = 0;
        for(const map of this.worlds.values()) total += map.size;
        return total;
    }

    clear(worldName = null){
        if(worldName){
            const map = this.worlds.get(worldName);
            if(map) map.clear();
            return;
        }
        this.worlds.clear();
    }
}
