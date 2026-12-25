export class EntityManager{

    constructor(){
        this.players = new Map();
        this.entities = new Map();
    }

    addPlayer(eid, data){
        if(eid === undefined || eid === null) return console.warn('[EntityManager] Invalid EID for addPlayer');
        const prev = this.players.get(eid);
        const player = { eid, name: data.name || prev?.name || 'Unknown', world: data.world || data.level || prev?.world || null, position: data.position || prev?.position || { x: 0, y: 0, z: 0, yaw: 0 }, ping: data.ping ?? prev?.ping ?? null, gamemode: data.gamemode ?? prev?.gamemode ?? null, face: prev?.face || null, faceCanvas: prev?.faceCanvas || null, faceUrl: prev?.faceUrl || null };
        this.players.set(eid, player);
        if(data.pixelArray) this.updateFace(eid, data.pixelArray);
    }

    removePlayer(eid){
        this.players.delete(eid);
    }

    updatePosition(eid, position, world = null){
        if(this.players.has(eid)){
            const p = this.players.get(eid);
            p.position = position;
            if(world) p.world = world;
            return;
        }
        if(this.entities.has(eid)){
            const e = this.entities.get(eid);
            e.position = position;
            if(world) e.world = world;
        }
    }

    updateFace(eid, pixelArray){
        const p = this.players.get(eid);
        if(!p || !pixelArray) return;
        p.face = pixelArray;
        const decoded = this._decodeFace(pixelArray);
        if(decoded){
            p.faceCanvas = decoded.canvas;
            p.faceUrl = decoded.url;
        }
    }

    addEntity(eid, data){
        if(eid === undefined || eid === null) return;
        this.entities.set(eid, { eid, type: data.type || 'entity', name: data.name || data.type || 'Entity', world: data.world || null, position: data.position || { x: 0, y: 0, z: 0, yaw: 0 } });
    }

    removeEntity(eid){
        this.entities.delete(eid);
    }

    getAllPlayers(){
        return Array.from(this.players.values());
    }

    getPlayersByWorld(worldName){
        const all = this.getAllPlayers();
        if(!worldName) return all;
        return all.filter((p) => !p.world || p.world === worldName);
    }

    getPlayer(eid){
        return this.players.get(eid) || null;
    }

    clear(){
        this.players.clear();
        this.entities.clear();
    }

    _decodeFace(raw){
        try{
            if(typeof raw === 'string' && raw.startsWith('data:image/')){
                const img = new Image();
                img.src = raw;
                return { canvas: img, url: raw };
            }
            let bytes = null;
            if(typeof raw === 'string'){
                const bin = atob(raw);
                bytes = new Uint8ClampedArray(bin.length);
                for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            }else if(Array.isArray(raw) && raw.length > 0 && typeof raw[0] === 'number'){
                bytes = new Uint8ClampedArray(raw);
            }else if(Array.isArray(raw) && raw.length > 0 && Array.isArray(raw[0])){
                const side = raw.length;
                const flat = new Uint8ClampedArray(side * side * 4);
                let idx = 0;
                for(let y = 0; y < side; y++){
                    for(let x = 0; x < side; x++){
                        const px = raw[y]?.[x];
                        if(Array.isArray(px)){
                            flat[idx++] = px[0] ?? 0;
                            flat[idx++] = px[1] ?? 0;
                            flat[idx++] = px[2] ?? 0;
                            flat[idx++] = px[3] ?? 255;
                        }else if(typeof px === 'string'){
                            const hex = px.replace('#', '');
                            const num = parseInt(hex, 16) || 0;
                            flat[idx++] = (num >> 16) & 255;
                            flat[idx++] = (num >> 8) & 255;
                            flat[idx++] = num & 255;
                            flat[idx++] = 255;
                        }else{
                            flat[idx++] = 128;
                            flat[idx++] = 128;
                            flat[idx++] = 128;
                            flat[idx++] = 255;
                        }
                    }
                }
                bytes = flat;
            }
            if(!bytes || bytes.length < 16) return null;
            let rgba = bytes;
            let side = Math.round(Math.sqrt(bytes.length / 4));
            if(side * side * 4 !== bytes.length){
                const rgbSide = Math.round(Math.sqrt(bytes.length / 3));
                if(rgbSide * rgbSide * 3 !== bytes.length) return null;
                side = rgbSide;
                rgba = new Uint8ClampedArray(side * side * 4);
                for(let i = 0, j = 0; i < bytes.length; i += 3, j += 4){
                    rgba[j] = bytes[i];
                    rgba[j + 1] = bytes[i + 1];
                    rgba[j + 2] = bytes[i + 2];
                    rgba[j + 3] = 255;
                }
            }
            const canvas = document.createElement('canvas');
            canvas.width = side;
            canvas.height = side;
            const ctx = canvas.getContext('2d');
            ctx.putImageData(new ImageData(rgba, side, side), 0, 0);
            return { canvas, url: canvas.toDataURL('image/png') };
        }catch(_){
            return null;
        }
    }
}
