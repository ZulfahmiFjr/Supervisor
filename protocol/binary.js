const zlib = require("zlib");

const MAGIC = Buffer.from("SVB1", "ascii");
const OP_CHUNKS = 1;
const OP_PALETTE = 2;
const FLAG_ZLIB = 1;
const CELL_BYTES = 5;
const CHUNK_CELLS = 256;
const CHUNK_BODY_BYTES = 8 + (CHUNK_CELLS * CELL_BYTES);
const MAGIC_DISK = Buffer.from("SVW2", "ascii");

function isBinaryFrame(buf){
    return Buffer.isBuffer(buf) && buf.length >= 6 && buf[0] === 0x53 && buf[1] === 0x56 && buf[2] === 0x42 && buf[3] === 0x31;
}

function packLegacyChunk(raw, fallbackWorld = "world"){
    if(!raw || raw.x === undefined || raw.z === undefined) return null;
    const world = String(raw.world || fallbackWorld || "world").trim() || "world";
    if(raw.ids instanceof Uint16Array && raw.ys instanceof Int16Array && raw.ds instanceof Uint8Array){
        return { world, x: raw.x | 0, z: raw.z | 0, ids: raw.ids, ys: raw.ys, ds: raw.ds };
    }
    const ids = new Uint16Array(CHUNK_CELLS);
    const ys = new Int16Array(CHUNK_CELLS);
    const ds = new Uint8Array(CHUNK_CELLS);
    const layer = raw.layer;
    if(Array.isArray(layer)){
        for(let x = 0; x < 16; x++){
            const col = layer[x];
            if(!Array.isArray(col)) continue;
            for(let z = 0; z < 16; z++){
                const cell = col[z];
                if(!cell) continue;
                const idx = (x << 4) | z;
                const id = cell.id !== undefined ? Number(cell.id) : Number(Object.values(cell)[0]);
                ids[idx] = Number.isFinite(id) ? (id & 0xffff) : 0;
                ys[idx] = Number.isFinite(Number(cell.y)) ? Math.max(-32768, Math.min(32767, Math.round(Number(cell.y)))) : 0;
                ds[idx] = Number.isFinite(Number(cell.d)) ? Math.max(0, Math.min(255, Math.round(Number(cell.d)))) : 0;
            }
        }
    }
    return { world, x: raw.x | 0, z: raw.z | 0, ids, ys, ds };
}

function encodeChunkBatch(worldName, chunks, paletteEntries = [], compress = true){
    const wBuf = Buffer.from(String(worldName || "world"), "utf8");
    const palPairs = [];
    let palSize = 0;
    for(const [id, name] of paletteEntries){
        const nBuf = Buffer.from(String(name), "utf8").subarray(0, 255);
        palPairs.push([Number(id) & 0xffff, nBuf]);
        palSize += 3 + nBuf.length;
    }
    const payloadLen = 2 + wBuf.length + 2 + palSize + 2 + (chunks.length * CHUNK_BODY_BYTES);
    const payload = Buffer.allocUnsafe(payloadLen);
    let off = 0;
    payload.writeUInt16LE(wBuf.length, off);
    off += 2;
    wBuf.copy(payload, off);
    off += wBuf.length;
    payload.writeUInt16LE(palPairs.length, off);
    off += 2;
    for(let i = 0; i < palPairs.length; i++){
        const [id, nBuf] = palPairs[i];
        payload.writeUInt16LE(id, off);
        off += 2;
        payload.writeUInt8(nBuf.length, off);
        off += 1;
        nBuf.copy(payload, off);
        off += nBuf.length;
    }
    payload.writeUInt16LE(chunks.length, off);
    off += 2;
    for(let c = 0; c < chunks.length; c++){
        const ch = chunks[c];
        payload.writeInt32LE(ch.x | 0, off);
        off += 4;
        payload.writeInt32LE(ch.z | 0, off);
        off += 4;
        for(let i = 0; i < CHUNK_CELLS; i++){
            payload.writeUInt16LE(ch.ids[i], off);
            payload.writeInt16LE(ch.ys[i], off + 2);
            payload.writeUInt8(ch.ds[i], off + 4);
            off += CELL_BYTES;
        }
    }
    const useZlib = compress && payload.length > 128;
    const body = useZlib ? zlib.deflateSync(payload, { level: 6 }) : payload;
    const header = Buffer.allocUnsafe(6);
    MAGIC.copy(header, 0);
    header[4] = OP_CHUNKS;
    header[5] = useZlib ? FLAG_ZLIB : 0;
    return Buffer.concat([header, body]);
}

function encodePaletteFrame(paletteEntries, compress = false){
    const pairs = [];
    let size = 2;
    for(const [id, name] of paletteEntries){
        const nBuf = Buffer.from(String(name), "utf8").subarray(0, 255);
        pairs.push([Number(id) & 0xffff, nBuf]);
        size += 3 + nBuf.length;
    }
    const payload = Buffer.allocUnsafe(size);
    let off = 0;
    payload.writeUInt16LE(pairs.length, off);
    off += 2;
    for(let i = 0; i < pairs.length; i++){
        const [id, nBuf] = pairs[i];
        payload.writeUInt16LE(id, off);
        off += 2;
        payload.writeUInt8(nBuf.length, off);
        off += 1;
        nBuf.copy(payload, off);
        off += nBuf.length;
    }
    const useZlib = compress && payload.length > 128;
    const body = useZlib ? zlib.deflateSync(payload, { level: 6 }) : payload;
    const header = Buffer.allocUnsafe(6);
    MAGIC.copy(header, 0);
    header[4] = OP_PALETTE;
    header[5] = useZlib ? FLAG_ZLIB : 0;
    return Buffer.concat([header, body]);
}

function decodeBinaryFrame(buf){
    if(!isBinaryFrame(buf)) return null;
    const opcode = buf[4];
    const flags = buf[5];
    const raw = (flags & FLAG_ZLIB) ? zlib.inflateSync(buf.subarray(6)) : buf.subarray(6);
    if(opcode === OP_PALETTE){
        let off = 0;
        const count = raw.readUInt16LE(off);
        off += 2;
        const palette = {};
        for(let i = 0; i < count; i++){
            const id = raw.readUInt16LE(off);
            const len = raw.readUInt8(off + 2);
            off += 3;
            palette[id] = raw.toString("utf8", off, off + len);
            off += len;
        }
        return { opcode, palette };
    }
    if(opcode === OP_CHUNKS){
        let off = 0;
        const wLen = raw.readUInt16LE(off);
        off += 2;
        const world = raw.toString("utf8", off, off + wLen) || "world";
        off += wLen;
        const palCount = raw.readUInt16LE(off);
        off += 2;
        const palette = {};
        for(let i = 0; i < palCount; i++){
            const id = raw.readUInt16LE(off);
            const len = raw.readUInt8(off + 2);
            off += 3;
            palette[id] = raw.toString("utf8", off, off + len);
            off += len;
        }
        const chunkCount = raw.readUInt16LE(off);
        off += 2;
        const chunks = [];
        for(let c = 0; c < chunkCount; c++){
            const x = raw.readInt32LE(off);
            const z = raw.readInt32LE(off + 4);
            off += 8;
            const ids = new Uint16Array(CHUNK_CELLS);
            const ys = new Int16Array(CHUNK_CELLS);
            const ds = new Uint8Array(CHUNK_CELLS);
            for(let i = 0; i < CHUNK_CELLS; i++){
                ids[i] = raw.readUInt16LE(off);
                ys[i] = raw.readInt16LE(off + 2);
                ds[i] = raw.readUInt8(off + 4);
                off += CELL_BYTES;
            }
            chunks.push({ world, x, z, ids, ys, ds });
        }
        return { opcode, world, palette, chunks };
    }
    return null;
}

function encodeDiskWorld(worldName, chunks, paletteEntries = []){
    const wBuf = Buffer.from(String(worldName || "world"), "utf8");
    const palPairs = [];
    let palSize = 0;
    for(const [id, name] of paletteEntries){
        const nBuf = Buffer.from(String(name), "utf8").subarray(0, 255);
        palPairs.push([Number(id) & 0xffff, nBuf]);
        palSize += 3 + nBuf.length;
    }
    const raw = Buffer.allocUnsafe(4 + 2 + wBuf.length + 2 + palSize + 4 + (chunks.length * CHUNK_BODY_BYTES));
    let off = 0;
    MAGIC_DISK.copy(raw, off);
    off += 4;
    raw.writeUInt16LE(wBuf.length, off);
    off += 2;
    wBuf.copy(raw, off);
    off += wBuf.length;
    raw.writeUInt16LE(palPairs.length, off);
    off += 2;
    for(let i = 0; i < palPairs.length; i++){
        const [id, nBuf] = palPairs[i];
        raw.writeUInt16LE(id, off);
        off += 2;
        raw.writeUInt8(nBuf.length, off);
        off += 1;
        nBuf.copy(raw, off);
        off += nBuf.length;
    }
    raw.writeUInt32LE(chunks.length, off);
    off += 4;
    for(let c = 0; c < chunks.length; c++){
        const ch = chunks[c];
        raw.writeInt32LE(ch.x | 0, off);
        off += 4;
        raw.writeInt32LE(ch.z | 0, off);
        off += 4;
        for(let i = 0; i < CHUNK_CELLS; i++){
            raw.writeUInt16LE(ch.ids[i], off);
            raw.writeInt16LE(ch.ys[i], off + 2);
            raw.writeUInt8(ch.ds[i], off + 4);
            off += CELL_BYTES;
        }
    }
    return raw;
}

function decodeDiskWorld(buf, fallbackWorld = "world"){
    if(buf.length >= 12 && buf[0] === 0x53 && buf[1] === 0x56 && buf[2] === 0x57 && buf[3] === 0x32){
        let off = 4;
        const wLen = buf.readUInt16LE(off);
        off += 2;
        const world = buf.toString("utf8", off, off + wLen) || fallbackWorld;
        off += wLen;
        const palCount = buf.readUInt16LE(off);
        off += 2;
        const palette = {};
        for(let i = 0; i < palCount; i++){
            const id = buf.readUInt16LE(off);
            const len = buf.readUInt8(off + 2);
            off += 3;
            palette[id] = buf.toString("utf8", off, off + len);
            off += len;
        }
        const chunkCount = buf.readUInt32LE(off);
        off += 4;
        const chunks = [];
        for(let c = 0; c < chunkCount; c++){
            const x = buf.readInt32LE(off);
            const z = buf.readInt32LE(off + 4);
            off += 8;
            const ids = new Uint16Array(CHUNK_CELLS);
            const ys = new Int16Array(CHUNK_CELLS);
            const ds = new Uint8Array(CHUNK_CELLS);
            for(let i = 0; i < CHUNK_CELLS; i++){
                ids[i] = buf.readUInt16LE(off);
                ys[i] = buf.readInt16LE(off + 2);
                ds[i] = buf.readUInt8(off + 4);
                off += CELL_BYTES;
            }
            chunks.push({ world, x, z, ids, ys, ds });
        }
        return { world, palette, chunks };
    }
    const parsed = JSON.parse(buf.toString("utf8"));
    const world = (!Array.isArray(parsed) && typeof parsed?.world === "string" && parsed.world.trim()) ? parsed.world.trim() : fallbackWorld;
    const entries = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.chunks) ? parsed.chunks : []);
    const palette = {};
    const chunks = [];
    for(const entry of entries){
        const raw = entry && entry.chunk ? entry.chunk : entry;
        if(raw && raw.palette && typeof raw.palette === "object") Object.assign(palette, raw.palette);
        const packed = packLegacyChunk(raw, world);
        if(packed) chunks.push(packed);
    }
    return { world, palette, chunks };
}

module.exports = { OP_CHUNKS, OP_PALETTE, FLAG_ZLIB, isBinaryFrame, packLegacyChunk, encodeChunkBatch, encodePaletteFrame, decodeBinaryFrame, encodeDiskWorld, decodeDiskWorld };
