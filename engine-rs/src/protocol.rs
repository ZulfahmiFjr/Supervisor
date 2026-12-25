use flate2::read::{GzDecoder, ZlibDecoder};
use flate2::write::{GzEncoder, ZlibEncoder};
use flate2::Compression;
use serde_json::Value;
use std::io::{Read, Write};

pub const OP_CHUNKS: u8 = 1;
pub const OP_PALETTE: u8 = 2;
pub const FLAG_ZLIB: u8 = 1;
pub const CHUNK_CELLS: usize = 256;
pub const CELL_BYTES: usize = 5;

#[derive(Clone)]
pub struct ChunkData{
    pub x: i32,
    pub z: i32,
    pub ids: [u16; CHUNK_CELLS],
    pub ys: [i16; CHUNK_CELLS],
    pub ds: [u8; CHUNK_CELLS],
}

pub enum BinaryPacket{
    Palette(Vec<(u16, String)>),
    Chunks{ world: String, palette: Vec<(u16, String)>, chunks: Vec<ChunkData> },
}

pub struct DiskWorld{
    pub world: String,
    pub palette: Vec<(u16, String)>,
    pub chunks: Vec<ChunkData>,
}

pub fn is_binary_frame(data: &[u8]) -> bool{
    data.len() >= 6 && &data[0..4] == b"SVB1"
}

fn read_u16_le(data: &[u8], off: &mut usize) -> Option<u16>{
    if *off + 2 > data.len(){ return None; }
    let v = u16::from_le_bytes([data[*off], data[*off + 1]]);
    *off += 2;
    Some(v)
}

fn read_i16_le(data: &[u8], off: &mut usize) -> Option<i16>{
    if *off + 2 > data.len(){ return None; }
    let v = i16::from_le_bytes([data[*off], data[*off + 1]]);
    *off += 2;
    Some(v)
}

fn read_i32_le(data: &[u8], off: &mut usize) -> Option<i32>{
    if *off + 4 > data.len(){ return None; }
    let v = i32::from_le_bytes([data[*off], data[*off + 1], data[*off + 2], data[*off + 3]]);
    *off += 4;
    Some(v)
}

fn read_u32_le(data: &[u8], off: &mut usize) -> Option<u32>{
    if *off + 4 > data.len(){ return None; }
    let v = u32::from_le_bytes([data[*off], data[*off + 1], data[*off + 2], data[*off + 3]]);
    *off += 4;
    Some(v)
}

fn read_u8(data: &[u8], off: &mut usize) -> Option<u8>{
    if *off >= data.len(){ return None; }
    let v = data[*off];
    *off += 1;
    Some(v)
}

fn read_str(data: &[u8], off: &mut usize, len: usize) -> Option<String>{
    if *off + len > data.len(){ return None; }
    let s = String::from_utf8_lossy(&data[*off..*off + len]).into_owned();
    *off += len;
    Some(s)
}

fn read_palette(data: &[u8], off: &mut usize) -> Option<Vec<(u16, String)>>{
    let count = read_u16_le(data, off)? as usize;
    let mut out = Vec::with_capacity(count.min(4096));
    for _ in 0..count{
        let id = read_u16_le(data, off)?;
        let len = read_u8(data, off)? as usize;
        let name = read_str(data, off, len)?;
        out.push((id, name));
    }
    Some(out)
}

fn read_chunks(data: &[u8], off: &mut usize, count: usize) -> Option<Vec<ChunkData>>{
    let mut chunks = Vec::with_capacity(count.min(4096));
    for _ in 0..count{
        let x = read_i32_le(data, off)?;
        let z = read_i32_le(data, off)?;
        let mut ids = [0u16; CHUNK_CELLS];
        let mut ys = [0i16; CHUNK_CELLS];
        let mut ds = [0u8; CHUNK_CELLS];
        for i in 0..CHUNK_CELLS{
            ids[i] = read_u16_le(data, off)?;
            ys[i] = read_i16_le(data, off)?;
            ds[i] = read_u8(data, off)?;
        }
        chunks.push(ChunkData{ x, z, ids, ys, ds });
    }
    Some(chunks)
}

pub fn decode_binary_frame(data: &[u8]) -> Option<BinaryPacket>{
    if !is_binary_frame(data){ return None; }
    let opcode = data[4];
    let flags = data[5];
    let payload_owned;
    let payload: &[u8] = if (flags & FLAG_ZLIB) != 0{
        let mut dec = ZlibDecoder::new(&data[6..]);
        let mut buf = Vec::new();
        dec.read_to_end(&mut buf).ok()?;
        payload_owned = buf;
        &payload_owned
    }else{
        &data[6..]
    };
    let mut off = 0usize;
    if opcode == OP_PALETTE{
        let palette = read_palette(payload, &mut off)?;
        return Some(BinaryPacket::Palette(palette));
    }
    if opcode == OP_CHUNKS{
        let wlen = read_u16_le(payload, &mut off)? as usize;
        let raw_world = read_str(payload, &mut off, wlen)?;
        let world = if raw_world.trim().is_empty(){ "world".to_string() }else{ raw_world.trim().to_string() };
        let palette = read_palette(payload, &mut off)?;
        let count = read_u16_le(payload, &mut off)? as usize;
        let chunks = read_chunks(payload, &mut off, count)?;
        return Some(BinaryPacket::Chunks{ world, palette, chunks });
    }
    None
}

#[allow(dead_code)]
pub fn encode_chunk_batch(world: &str, chunks: &[ChunkData], palette: &[(u16, String)], compress: bool) -> Vec<u8>{
    let wb = world.as_bytes();
    let mut payload = Vec::with_capacity(6 + wb.len() + chunks.len() * (8 + CHUNK_CELLS * CELL_BYTES));
    payload.extend_from_slice(&(wb.len().min(65535) as u16).to_le_bytes());
    payload.extend_from_slice(&wb[..wb.len().min(65535)]);
    payload.extend_from_slice(&(palette.len().min(65535) as u16).to_le_bytes());
    for (id, name) in palette.iter().take(65535){
        let nb = name.as_bytes();
        let nlen = nb.len().min(255);
        payload.extend_from_slice(&id.to_le_bytes());
        payload.push(nlen as u8);
        payload.extend_from_slice(&nb[..nlen]);
    }
    payload.extend_from_slice(&(chunks.len().min(65535) as u16).to_le_bytes());
    for ch in chunks.iter().take(65535){
        payload.extend_from_slice(&ch.x.to_le_bytes());
        payload.extend_from_slice(&ch.z.to_le_bytes());
        for i in 0..CHUNK_CELLS{
            payload.extend_from_slice(&ch.ids[i].to_le_bytes());
            payload.extend_from_slice(&ch.ys[i].to_le_bytes());
            payload.push(ch.ds[i]);
        }
    }
    let use_zlib = compress && payload.len() > 128;
    let mut out = Vec::with_capacity(6 + payload.len());
    out.extend_from_slice(b"SVB1");
    out.push(OP_CHUNKS);
    out.push(if use_zlib{ FLAG_ZLIB }else{ 0 });
    if use_zlib{
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
        let _ = enc.write_all(&payload);
        if let Ok(comp) = enc.finish(){ out.extend_from_slice(&comp); return out; }
        out[5] = 0;
    }
    out.extend_from_slice(&payload);
    out
}

pub fn parse_legacy_chunk(val: &Value, fallback_world: &str) -> Option<(String, ChunkData, Vec<(u16, String)>)>{
    let x = val.get("x")?.as_i64()? as i32;
    let z = val.get("z")?.as_i64()? as i32;
    let world = val.get("world").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or(fallback_world).to_string();
    let mut palette = Vec::new();
    if let Some(obj) = val.get("palette").and_then(|v| v.as_object()){
        for (k, v) in obj{
            if let (Ok(id), Some(name)) = (k.parse::<u16>(), v.as_str()){ palette.push((id, name.to_string())); }
        }
    }
    let mut ids = [0u16; CHUNK_CELLS];
    let mut ys = [0i16; CHUNK_CELLS];
    let mut ds = [0u8; CHUNK_CELLS];
    if let Some(layer) = val.get("layer").and_then(|v| v.as_array()){
        for (lx, col_val) in layer.iter().enumerate().take(16){
            if let Some(col) = col_val.as_array(){
                for (lz, cell) in col.iter().enumerate().take(16){
                    let idx = (lx << 4) | lz;
                    let id = cell.get("id").and_then(|v| v.as_u64()).or_else(|| cell.as_object().and_then(|m| m.values().next()).and_then(|v| v.as_u64())).unwrap_or(0);
                    let y = cell.get("y").and_then(|v| v.as_i64()).unwrap_or(0).clamp(-32768, 32767);
                    let d = cell.get("d").and_then(|v| v.as_u64()).unwrap_or(0).min(255);
                    ids[idx] = (id & 0xffff) as u16;
                    ys[idx] = y as i16;
                    ds[idx] = d as u8;
                }
            }
        }
    }
    Some((world, ChunkData{ x, z, ids, ys, ds }, palette))
}

pub fn encode_disk_world_gz(world: &str, chunks: &[ChunkData], palette: &[(u16, String)]) -> std::io::Result<Vec<u8>>{
    let wb = world.as_bytes();
    let mut raw = Vec::with_capacity(12 + wb.len() + chunks.len() * (8 + CHUNK_CELLS * CELL_BYTES));
    raw.extend_from_slice(b"SVW2");
    raw.extend_from_slice(&(wb.len().min(65535) as u16).to_le_bytes());
    raw.extend_from_slice(&wb[..wb.len().min(65535)]);
    raw.extend_from_slice(&(palette.len().min(65535) as u16).to_le_bytes());
    for (id, name) in palette.iter().take(65535){
        let nb = name.as_bytes();
        let nlen = nb.len().min(255);
        raw.extend_from_slice(&id.to_le_bytes());
        raw.push(nlen as u8);
        raw.extend_from_slice(&nb[..nlen]);
    }
    raw.extend_from_slice(&(chunks.len() as u32).to_le_bytes());
    for ch in chunks{
        raw.extend_from_slice(&ch.x.to_le_bytes());
        raw.extend_from_slice(&ch.z.to_le_bytes());
        for i in 0..CHUNK_CELLS{
            raw.extend_from_slice(&ch.ids[i].to_le_bytes());
            raw.extend_from_slice(&ch.ys[i].to_le_bytes());
            raw.push(ch.ds[i]);
        }
    }
    let mut enc = GzEncoder::new(Vec::new(), Compression::default());
    enc.write_all(&raw)?;
    enc.finish()
}

pub fn decode_disk_world_gz(compressed: &[u8], fallback_world: &str) -> Option<DiskWorld>{
    let mut dec = GzDecoder::new(compressed);
    let mut buf = Vec::new();
    dec.read_to_end(&mut buf).ok()?;
    if buf.len() >= 12 && &buf[0..4] == b"SVW2"{
        let mut off = 4usize;
        let wlen = read_u16_le(&buf, &mut off)? as usize;
        let raw_w = read_str(&buf, &mut off, wlen)?;
        let world = if raw_w.trim().is_empty(){ fallback_world.to_string() }else{ raw_w.trim().to_string() };
        let palette = read_palette(&buf, &mut off)?;
        let count = read_u32_le(&buf, &mut off)? as usize;
        let chunks = read_chunks(&buf, &mut off, count)?;
        return Some(DiskWorld{ world, palette, chunks });
    }
    let parsed: Value = serde_json::from_slice(&buf).ok()?;
    let world = parsed.get("world").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or(fallback_world).to_string();
    let entries = if let Some(arr) = parsed.as_array(){ arr }else{ parsed.get("chunks")?.as_array()? };
    let mut palette = Vec::new();
    let mut chunks = Vec::new();
    for entry in entries{
        let raw = entry.get("chunk").unwrap_or(entry);
        if let Some((_, ch, pal)) = parse_legacy_chunk(raw, &world){
            palette.extend(pal);
            chunks.push(ch);
        }
    }
    Some(DiskWorld{ world, palette, chunks })
}
