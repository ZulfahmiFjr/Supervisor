const OP_CHUNKS = 1;
const OP_PALETTE = 2;
const FLAG_ZLIB = 1;
const CHUNK_CELLS = 256;
const CELL_BYTES = 5;
const decoder = new TextDecoder();

async function inflateZlib(bytes){
    if(typeof DecompressionStream === 'undefined') throw new Error('DecompressionStream tidak tersedia di browser');
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
}

export async function decodeBinaryFrame(buffer){
    const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if(u8.byteLength < 6 || u8[0] !== 0x53 || u8[1] !== 0x56 || u8[2] !== 0x42 || u8[3] !== 0x31) return null;
    const opcode = u8[4];
    const flags = u8[5];
    const body = (flags & FLAG_ZLIB) ? await inflateZlib(u8.subarray(6)) : u8.subarray(6);
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    if(opcode === OP_PALETTE){
        let off = 0;
        const count = dv.getUint16(off, true);
        off += 2;
        const palette = {};
        for(let i = 0; i < count; i++){
            const id = dv.getUint16(off, true);
            const len = dv.getUint8(off + 2);
            off += 3;
            palette[id] = decoder.decode(body.subarray(off, off + len));
            off += len;
        }
        return { opcode, palette };
    }
    if(opcode === OP_CHUNKS){
        let off = 0;
        const wLen = dv.getUint16(off, true);
        off += 2;
        const world = decoder.decode(body.subarray(off, off + wLen)) || 'world';
        off += wLen;
        const palCount = dv.getUint16(off, true);
        off += 2;
        const palette = {};
        for(let i = 0; i < palCount; i++){
            const id = dv.getUint16(off, true);
            const len = dv.getUint8(off + 2);
            off += 3;
            palette[id] = decoder.decode(body.subarray(off, off + len));
            off += len;
        }
        const chunkCount = dv.getUint16(off, true);
        off += 2;
        const chunks = [];
        for(let c = 0; c < chunkCount; c++){
            const x = dv.getInt32(off, true);
            const z = dv.getInt32(off + 4, true);
            off += 8;
            const ids = new Uint16Array(CHUNK_CELLS);
            const ys = new Int16Array(CHUNK_CELLS);
            const ds = new Uint8Array(CHUNK_CELLS);
            for(let i = 0; i < CHUNK_CELLS; i++){
                ids[i] = dv.getUint16(off, true);
                ys[i] = dv.getInt16(off + 2, true);
                ds[i] = dv.getUint8(off + 4);
                off += CELL_BYTES;
            }
            chunks.push({ world, x, z, ids, ys, ds });
        }
        return { opcode, world, palette, chunks };
    }
    return null;
}

export const BinaryOpcodes = { CHUNKS: OP_CHUNKS, PALETTE: OP_PALETTE };
