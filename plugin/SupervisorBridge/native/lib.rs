#![allow(clippy::missing_safety_doc)]

use std::slice;

const MAGIC_SVB1: [u8; 4] = *b"SVB1";
const OP_CHUNKS: u8 = 1;

#[no_mangle]
pub extern "C" fn sv_ffi_version() -> u32{
    300
}

#[no_mangle]
pub unsafe extern "C" fn sv_encode_chunk_payload(world_ptr: *const u8, world_len: usize, cx: i32, cz: i32, ids_ptr: *const u16, ys_ptr: *const i16, ds_ptr: *const u8, pal_blob_ptr: *const u8, pal_blob_len: usize, pal_count: u16, out_ptr: *mut u8, out_cap: usize) -> i32{
    if world_ptr.is_null() || ids_ptr.is_null() || ys_ptr.is_null() || ds_ptr.is_null() || out_ptr.is_null(){ return -1; }
    if pal_blob_len > 0 && pal_blob_ptr.is_null(){ return -2; }
    let wlen = world_len.min(65535);
    let total = 2 + wlen + 2 + pal_blob_len + 2 + 8 + (256 * 5);
    if total > out_cap{ return -3; }
    let world = slice::from_raw_parts(world_ptr, wlen);
    let ids = slice::from_raw_parts(ids_ptr, 256);
    let ys = slice::from_raw_parts(ys_ptr, 256);
    let ds = slice::from_raw_parts(ds_ptr, 256);
    let out = slice::from_raw_parts_mut(out_ptr, total);
    let mut off = 0usize;
    out[off..off + 2].copy_from_slice(&(wlen as u16).to_le_bytes());
    off += 2;
    out[off..off + wlen].copy_from_slice(world);
    off += wlen;
    out[off..off + 2].copy_from_slice(&pal_count.to_le_bytes());
    off += 2;
    if pal_blob_len > 0{
        let pal = slice::from_raw_parts(pal_blob_ptr, pal_blob_len);
        out[off..off + pal_blob_len].copy_from_slice(pal);
        off += pal_blob_len;
    }
    out[off..off + 2].copy_from_slice(&1u16.to_le_bytes());
    off += 2;
    out[off..off + 4].copy_from_slice(&cx.to_le_bytes());
    off += 4;
    out[off..off + 4].copy_from_slice(&cz.to_le_bytes());
    off += 4;
    for i in 0..256usize{
        out[off..off + 2].copy_from_slice(&ids[i].to_le_bytes());
        out[off + 2..off + 4].copy_from_slice(&ys[i].to_le_bytes());
        out[off + 4] = ds[i];
        off += 5;
    }
    off as i32
}

#[no_mangle]
pub unsafe extern "C" fn sv_wrap_svb1_header(opcode: u8, flags: u8, body_ptr: *const u8, body_len: usize, out_ptr: *mut u8, out_cap: usize) -> i32{
    if out_ptr.is_null() || (body_len > 0 && body_ptr.is_null()){ return -1; }
    let total = 6 + body_len;
    if total > out_cap{ return -2; }
    let out = slice::from_raw_parts_mut(out_ptr, total);
    out[0..4].copy_from_slice(&MAGIC_SVB1);
    out[4] = if opcode == 0{ OP_CHUNKS }else{ opcode };
    out[5] = flags;
    if body_len > 0{
        let body = slice::from_raw_parts(body_ptr, body_len);
        out[6..total].copy_from_slice(body);
    }
    total as i32
}

#[no_mangle]
pub unsafe extern "C" fn sv_extract_skin_face(skin_ptr: *const u8, skin_len: usize, out_ptr: *mut u8, out_cap: usize) -> i32{
    if skin_ptr.is_null() || out_ptr.is_null() || out_cap < 256{ return -1; }
    let (width, scale, has_overlay) = match skin_len{
        8192 => (64usize, 1usize, false),
        16384 => (64usize, 1usize, true),
        65536 => (128usize, 2usize, true),
        _ => return -2,
    };
    let skin = slice::from_raw_parts(skin_ptr, skin_len);
    let out = slice::from_raw_parts_mut(out_ptr, 256);
    for fy in 0..8usize{
        for fx in 0..8usize{
            let bx = (8 + fx) * scale;
            let by = (8 + fy) * scale;
            let mut r = 0u32;
            let mut g = 0u32;
            let mut b = 0u32;
            let samples = (scale * scale) as u32;
            for sy in 0..scale{
                for sx in 0..scale{
                    let base_off = ((by + sy) * width + (bx + sx)) * 4;
                    let mut pr = skin[base_off] as u32;
                    let mut pg = skin[base_off + 1] as u32;
                    let mut pb = skin[base_off + 2] as u32;
                    if has_overlay{
                        let hx = (40 + fx) * scale + sx;
                        let hy = (8 + fy) * scale + sy;
                        let hat_off = (hy * width + hx) * 4;
                        let ha = skin[hat_off + 3] as u32;
                        if ha > 0{
                            let inv = 255 - ha;
                            pr = (skin[hat_off] as u32 * ha + pr * inv) / 255;
                            pg = (skin[hat_off + 1] as u32 * ha + pg * inv) / 255;
                            pb = (skin[hat_off + 2] as u32 * ha + pb * inv) / 255;
                        }
                    }
                    r += pr;
                    g += pg;
                    b += pb;
                }
            }
            let dst = (fy * 8 + fx) * 4;
            out[dst] = (r / samples) as u8;
            out[dst + 1] = (g / samples) as u8;
            out[dst + 2] = (b / samples) as u8;
            out[dst + 3] = 255;
        }
    }
    256
}

#[no_mangle]
pub unsafe extern "C" fn sv_pack_ws_frame(opcode: u8, payload_ptr: *const u8, payload_len: usize, mask_key: u32, out_ptr: *mut u8, out_cap: usize) -> i32{
    if out_ptr.is_null() || (payload_len > 0 && payload_ptr.is_null()){ return -1; }
    let header_len = if payload_len < 126{ 6 }else if payload_len <= 65535{ 8 }else{ 14 };
    let total = header_len + payload_len;
    if total > out_cap{ return -2; }
    let out = slice::from_raw_parts_mut(out_ptr, total);
    out[0] = 0x80 | (opcode & 0x0f);
    let mut off = 2usize;
    if payload_len < 126{
        out[1] = 0x80 | (payload_len as u8);
    }else if payload_len <= 65535{
        out[1] = 0x80 | 126;
        out[2..4].copy_from_slice(&(payload_len as u16).to_be_bytes());
        off = 4;
    }else{
        out[1] = 0x80 | 127;
        out[2..10].copy_from_slice(&(payload_len as u64).to_be_bytes());
        off = 10;
    }
    let mask = mask_key.to_be_bytes();
    out[off..off + 4].copy_from_slice(&mask);
    off += 4;
    if payload_len > 0{
        let payload = slice::from_raw_parts(payload_ptr, payload_len);
        for i in 0..payload_len{ out[off + i] = payload[i] ^ mask[i & 3]; }
    }
    total as i32
}
