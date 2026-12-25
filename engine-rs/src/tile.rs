use crate::protocol::ChunkData;
use dashmap::DashMap;
use std::collections::{HashMap, HashSet};

pub const TILE_CHUNKS: i32 = 16;
pub const TILE_PIXELS: usize = 256;
pub const TILE_25D_PIXELS: usize = 512;
pub const ISO_BASE_Y: i32 = 64;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum RenderMode{
    Flat2D = 0,
    Relief25D = 1,
    Iso3D = 2,
}

impl RenderMode{

    pub fn from_str(s: &str) -> Self{
        match s.trim().to_ascii_lowercase().as_str(){
            "25d" | "2.5d" | "relief" => Self::Relief25D,
            "iso" | "iso3d" | "3d" => Self::Iso3D,
            _ => Self::Flat2D,
        }
    }

    pub fn as_str(&self) -> &'static str{
        match self{
            Self::Flat2D => "2d",
            Self::Relief25D => "25d",
            Self::Iso3D => "iso",
        }
    }
}

const COLOR_KEYWORDS: &[(&str, [u8; 3])] = &[
    ("water", [38, 98, 214]), ("kelp", [36, 104, 182]), ("seagrass", [40, 114, 178]),
    ("lava", [232, 92, 34]), ("magma", [164, 62, 32]),
    ("blue_ice", [116, 168, 248]), ("packed_ice", [140, 182, 244]), ("ice", [158, 202, 248]),
    ("snow", [238, 244, 248]), ("powder_snow", [244, 248, 252]),
    ("cherry_leaves", [236, 166, 196]), ("azalea", [92, 146, 64]), ("mangrove_leaves", [72, 118, 52]), ("spruce_leaves", [54, 96, 62]), ("birch_leaves", [102, 144, 72]), ("dark_oak_leaves", [48, 96, 42]), ("leaves", [62, 134, 54]), ("leaf", [62, 134, 54]),
    ("moss", [98, 138, 52]), ("grass_path", [158, 134, 82]), ("dirt_path", [158, 134, 82]), ("farmland", [112, 74, 46]), ("grass", [96, 168, 72]), ("fern", [82, 146, 64]), ("vine", [66, 128, 52]), ("lily_pad", [58, 126, 52]), ("bamboo", [116, 166, 54]), ("cactus", [74, 128, 56]), ("sugar_cane", [136, 186, 92]),
    ("podzol", [116, 86, 50]), ("mycelium", [126, 108, 120]), ("mud", [66, 60, 62]), ("coarse_dirt", [122, 86, 58]), ("dirt", [134, 96, 67]),
    ("red_sandstone", [186, 98, 46]), ("red_sand", [198, 108, 48]), ("sandstone", [214, 200, 148]), ("sand", [224, 212, 164]), ("gravel", [138, 134, 130]), ("clay", [158, 164, 176]),
    ("deepslate", [76, 78, 84]), ("blackstone", [46, 42, 50]), ("basalt", [82, 82, 88]), ("obsidian", [30, 22, 46]), ("bedrock", [54, 54, 54]), ("granite", [152, 108, 90]), ("diorite", [186, 186, 188]), ("andesite", [132, 134, 136]), ("calcite", [222, 222, 216]), ("tuff", [108, 110, 102]), ("cobblestone", [122, 122, 122]), ("stone_brick", [120, 120, 122]), ("stone", [116, 118, 122]),
    ("cherry_plank", [226, 176, 172]), ("cherry_log", [74, 46, 56]), ("birch", [206, 194, 152]), ("spruce", [108, 82, 52]), ("dark_oak", [74, 52, 34]), ("acacia", [172, 96, 56]), ("jungle", [162, 116, 82]), ("mangrove", [120, 56, 54]), ("oak", [162, 130, 78]), ("plank", [162, 130, 78]), ("log", [110, 86, 58]), ("wood", [126, 98, 66]), ("fence", [148, 116, 74]), ("slab", [134, 126, 116]), ("stairs", [134, 126, 116]),
    ("prismarine", [96, 156, 148]), ("copper", [184, 106, 78]), ("amethyst", [146, 102, 198]), ("quartz", [232, 226, 218]), ("brick", [152, 92, 74]), ("iron", [200, 204, 208]), ("gold", [236, 196, 62]), ("diamond", [86, 214, 210]), ("emerald", [58, 198, 108]), ("redstone", [186, 46, 40]), ("lapis", [46, 84, 176]), ("coal", [68, 68, 72]),
    ("netherrack", [112, 42, 42]), ("crimson", [138, 42, 62]), ("warped", [42, 128, 122]), ("soul_sand", [84, 64, 52]), ("soul_soil", [76, 58, 48]), ("glowstone", [226, 186, 104]), ("end_stone", [218, 214, 156]), ("purpur", [168, 122, 168]),
    ("wheat", [198, 172, 78]), ("carrot", [94, 154, 62]), ("potato", [94, 154, 62]), ("melon", [126, 164, 48]), ("pumpkin", [204, 122, 34]), ("hay", [196, 164, 56]),
    ("red_", [176, 52, 48]), ("orange_", [224, 124, 42]), ("yellow_", [232, 206, 64]), ("lime_", [124, 196, 48]), ("green_", [76, 124, 46]), ("cyan_", [44, 138, 148]), ("light_blue_", [102, 176, 224]), ("blue_", [54, 82, 176]), ("purple_", [128, 62, 176]), ("magenta_", [186, 76, 168]), ("pink_", [232, 142, 174]), ("white_", [234, 236, 238]), ("light_gray_", [162, 164, 166]), ("gray_", [84, 88, 94]), ("black_", [36, 38, 44]), ("brown_", [116, 78, 52]),
    ("terracotta", [154, 96, 72]), ("concrete", [148, 152, 158]), ("wool", [216, 218, 222]), ("glass", [176, 210, 224]), ("lantern", [232, 184, 92]), ("torch", [238, 196, 98]), ("rail", [142, 136, 128]), ("flower", [218, 112, 138]), ("poppy", [206, 58, 54]), ("dandelion", [236, 212, 62]),
];

fn legacy_id_rgb(id: u16) -> Option<[u8; 3]>{
    match id{
        1 => Some([112, 112, 112]), 2 => Some([93, 168, 72]), 3 => Some([134, 96, 67]), 4 => Some([122, 122, 122]), 5 => Some([162, 130, 78]), 7 => Some([54, 54, 54]), 8 | 9 => Some([40, 96, 209]), 10 | 11 => Some([224, 96, 32]), 12 => Some([219, 207, 160]), 13 => Some([138, 134, 130]), 17 => Some([108, 84, 54]), 18 => Some([58, 128, 52]), 24 => Some([216, 202, 152]), 31 => Some([86, 156, 66]), 45 => Some([152, 90, 72]), 49 => Some([28, 22, 42]), 78 => Some([236, 242, 246]), 79 => Some([152, 196, 245]), 80 => Some([240, 246, 250]), 82 => Some([158, 164, 176]), 87 => Some([112, 42, 42]), 88 => Some([84, 64, 52]), 110 => Some([118, 102, 118]), 121 => Some([219, 214, 156]), 159 => Some([152, 94, 68]), 161 => Some([52, 116, 48]), 174 => Some([142, 184, 242]), 175 => Some([86, 156, 66]), _ => None,
    }
}

fn hash_rgb(name: &str) -> [u8; 3]{
    let mut h: u32 = 2166136261;
    for b in name.bytes(){ h = (h ^ (b as u32)).wrapping_mul(16777619); }
    [90 + ((h & 0x3f) as u8), 90 + (((h >> 6) & 0x3f) as u8), 90 + (((h >> 12) & 0x3f) as u8)]
}

#[derive(Clone, Copy)]
pub struct BlockVisual{
    pub rgb: [u8; 3],
    pub side_rgb: [u8; 3],
    pub is_water: bool,
}

pub fn resolve_block_visual(id: u16, palette: &DashMap<u16, String>) -> BlockVisual{
    if let Some(entry) = palette.get(&id){
        let lower = entry.value().to_lowercase();
        let is_water = id == 8 || id == 9 || lower.contains("water") || lower.contains("liquid");
        let is_grass_top = id == 2 || (lower.contains("grass") && !lower.contains("seagrass") && !lower.contains("tall") && !lower.contains("fern"));
        let mut rgb = None;
        for (kw, c) in COLOR_KEYWORDS{
            if lower.contains(kw){ rgb = Some(*c); break; }
        }
        let base = rgb.or_else(|| legacy_id_rgb(id)).unwrap_or_else(|| hash_rgb(&lower));
        let side = if is_grass_top{ [134, 96, 67] }else if lower.contains("snow") && !lower.contains("powder"){ [214, 224, 232] }else{ base };
        return BlockVisual{ rgb: base, side_rgb: side, is_water };
    }
    let is_water = id == 8 || id == 9;
    let base = legacy_id_rgb(id).unwrap_or([75, 85, 99]);
    let side = if id == 2{ [134, 96, 67] }else{ base };
    BlockVisual{ rgb: base, side_rgb: side, is_water }
}

pub fn rot_world_to_uv(wx: i32, wz: i32, rot: u8) -> (i32, i32){
    match rot & 3{
        1 => (wz, -wx),
        2 => (-wx, -wz),
        3 => (-wz, wx),
        _ => (wx, wz),
    }
}

pub fn rot_uv_to_world(u: i32, v: i32, rot: u8) -> (i32, i32){
    match rot & 3{
        1 => (-v, u),
        2 => (-u, -v),
        3 => (v, -u),
        _ => (u, v),
    }
}

fn hillshade(hl: i16, hr: i16, hu: i16, hd: i16) -> f32{
    let dx = (hr - hl) as f32;
    let dz = (hd - hu) as f32;
    let inv_len = 1.0 / (dx * dx + 4.0 + dz * dz).sqrt().max(1e-6);
    let nx = -dx * inv_len;
    let ny = 2.0 * inv_len;
    let nz = -dz * inv_len;
    let sun_inv = 1.0 / 3.0_f32.sqrt();
    let d = ((-nx + ny + nz) * sun_inv).clamp(0.0, 1.0);
    0.6 + 0.4 * d
}

fn shade_rgb(rgb: [u8; 3], factor: f32) -> [u8; 3]{
    [((rgb[0] as f32) * factor).round().clamp(0.0, 255.0) as u8, ((rgb[1] as f32) * factor).round().clamp(0.0, 255.0) as u8, ((rgb[2] as f32) * factor).round().clamp(0.0, 255.0) as u8]
}

fn apply_water_depth(rgb: [u8; 3], depth: u8) -> [u8; 3]{
    let ratio = ((depth as f32) / 15.0).clamp(0.0, 1.0);
    let dark = 1.0 - (ratio * 0.45);
    [((rgb[0] as f32) * dark).round().clamp(0.0, 255.0) as u8, ((rgb[1] as f32) * dark + 80.0 * ratio * 0.22).round().clamp(0.0, 255.0) as u8, ((rgb[2] as f32) * dark + 200.0 * ratio * 0.22).round().clamp(0.0, 255.0) as u8]
}

fn encode_rgba_png(rgba: &[u8], width: u32, height: u32) -> Option<Vec<u8>>{
    let mut out = Vec::with_capacity(16384);
    let mut enc = png::Encoder::new(&mut out, width, height);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.set_compression(png::Compression::Fast);
    let mut writer = enc.write_header().ok()?;
    writer.write_image_data(rgba).ok()?;
    drop(writer);
    Some(out)
}

#[derive(Clone, Copy)]
struct SampleCell{
    valid: bool,
    id: u16,
    y: i16,
    d: u8,
}

fn build_padded_window(chunks: &DashMap<(i32, i32), ChunkData>, base_wx: i32, base_wz: i32, pad: i32) -> (Vec<SampleCell>, usize, bool){
    let span = (TILE_PIXELS as i32) + pad * 2;
    let side = span as usize;
    let mut grid = vec![SampleCell{ valid: false, id: 0, y: 0, d: 0 }; side * side];
    let cx_min = (base_wx - pad).div_euclid(16);
    let cx_max = (base_wx + (TILE_PIXELS as i32) + pad - 1).div_euclid(16);
    let cz_min = (base_wz - pad).div_euclid(16);
    let cz_max = (base_wz + (TILE_PIXELS as i32) + pad - 1).div_euclid(16);
    let mut has_core = false;
    for cx in cx_min..=cx_max{
        for cz in cz_min..=cz_max{
            let Some(ch) = chunks.get(&(cx, cz)) else { continue; };
            let cwx = cx * 16;
            let cwz = cz * 16;
            for lx in 0..16i32{
                let gx = (cwx + lx) - (base_wx - pad);
                if gx < 0 || gx >= span{ continue; }
                for lz in 0..16i32{
                    let gz = (cwz + lz) - (base_wz - pad);
                    if gz < 0 || gz >= span{ continue; }
                    let idx = ((lx as usize) << 4) | (lz as usize);
                    let id = ch.ids[idx];
                    let y = ch.ys[idx];
                    let d = ch.ds[idx];
                    if id == 0 && y == 0 && d == 0{ continue; }
                    grid[(gz as usize) * side + (gx as usize)] = SampleCell{ valid: true, id, y, d };
                    if gx >= pad && gx < pad + (TILE_PIXELS as i32) && gz >= pad && gz < pad + (TILE_PIXELS as i32){ has_core = true; }
                }
            }
        }
    }
    (grid, side, has_core)
}

pub fn render_tile_png(chunks: &DashMap<(i32, i32), ChunkData>, palette: &DashMap<u16, String>, tx: i32, tz: i32, mode: RenderMode, rot: u8, use_hillshade: bool, use_contours: bool, use_water: bool) -> Option<Vec<u8>>{
    match mode{
        RenderMode::Flat2D => render_flat_2d(chunks, palette, tx, tz, use_hillshade, use_contours, use_water),
        RenderMode::Relief25D => render_relief_25d(chunks, palette, tx, tz, use_hillshade, use_contours, use_water),
        RenderMode::Iso3D => render_iso_3d(chunks, palette, tx, tz, rot & 3, use_hillshade, use_contours, use_water),
    }
}

fn render_flat_2d(chunks: &DashMap<(i32, i32), ChunkData>, palette: &DashMap<u16, String>, tx: i32, tz: i32, use_hillshade: bool, use_contours: bool, use_water: bool) -> Option<Vec<u8>>{
    let pad = 2i32;
    let (grid, side, has_core) = build_padded_window(chunks, tx * 256, tz * 256, pad);
    if !has_core{ return None; }
    let mut vis_cache: HashMap<u16, BlockVisual> = HashMap::new();
    let mut rgba = vec![0u8; TILE_PIXELS * TILE_PIXELS * 4];
    for lz in 0..TILE_PIXELS{
        let gz = lz + (pad as usize);
        for lx in 0..TILE_PIXELS{
            let gx = lx + (pad as usize);
            let cell = grid[gz * side + gx];
            if !cell.valid{ continue; }
            let vis = *vis_cache.entry(cell.id).or_insert_with(|| resolve_block_visual(cell.id, palette));
            let shade = if use_hillshade{
                let cl = grid[gz * side + (gx - 1)];
                let cr = grid[gz * side + (gx + 1)];
                let cu = grid[(gz - 1) * side + gx];
                let cd = grid[(gz + 1) * side + gx];
                hillshade(if cl.valid{ cl.y }else{ cell.y }, if cr.valid{ cr.y }else{ cell.y }, if cu.valid{ cu.y }else{ cell.y }, if cd.valid{ cd.y }else{ cell.y })
            }else{
                1.0
            };
            let mut rgb = shade_rgb(vis.rgb, shade);
            if use_water && cell.d > 0 && vis.is_water{ rgb = apply_water_depth(rgb, cell.d); }
            if use_contours{
                let cr = grid[gz * side + (gx + 1)];
                let cd = grid[(gz + 1) * side + gx];
                let band = cell.y.div_euclid(8);
                if (cr.valid && cr.y.div_euclid(8) != band) || (cd.valid && cd.y.div_euclid(8) != band){ rgb = shade_rgb(rgb, 0.68); }
            }
            let off = (lz * TILE_PIXELS + lx) * 4;
            rgba[off] = rgb[0];
            rgba[off + 1] = rgb[1];
            rgba[off + 2] = rgb[2];
            rgba[off + 3] = 255;
        }
    }
    encode_rgba_png(&rgba, TILE_PIXELS as u32, TILE_PIXELS as u32)
}

fn render_relief_25d(chunks: &DashMap<(i32, i32), ChunkData>, palette: &DashMap<u16, String>, tx: i32, tz: i32, use_hillshade: bool, use_contours: bool, use_water: bool) -> Option<Vec<u8>>{
    let pad = 16i32;
    let (grid, side, has_core) = build_padded_window(chunks, tx * 256, tz * 256, pad);
    if !has_core{ return None; }
    let mut vis_cache: HashMap<u16, BlockVisual> = HashMap::new();
    let mut rgba = vec![0u8; TILE_25D_PIXELS * TILE_25D_PIXELS * 4];
    for lz in -8i32..(TILE_PIXELS as i32){
        let gz = (lz + pad) as usize;
        for lx in 0..TILE_PIXELS{
            let gx = lx + (pad as usize);
            let cell = grid[gz * side + gx];
            if !cell.valid{ continue; }
            let vis = *vis_cache.entry(cell.id).or_insert_with(|| resolve_block_visual(cell.id, palette));
            let cl = grid[gz * side + (gx - 1)];
            let cr = grid[gz * side + (gx + 1)];
            let cu = grid[(gz - 1) * side + gx];
            let cd = grid[(gz + 1) * side + gx];
            let yl = if cl.valid{ cl.y }else{ cell.y };
            let yr = if cr.valid{ cr.y }else{ cell.y };
            let yu = if cu.valid{ cu.y }else{ cell.y };
            let yd = if cd.valid{ cd.y }else{ cell.y };
            let mut factor = if use_hillshade{ hillshade(yl, yr, yu, yd) }else{ 1.0 };
            if use_hillshade{
                let mut shadow = 1.0_f32;
                for step in 1..=14usize{
                    let sc = grid[(gz - step) * side + (gx - step)];
                    if sc.valid && (sc.y as f32) > (cell.y as f32) + (step as f32) * 1.15{
                        shadow = 0.66;
                        break;
                    }
                }
                let mut ao_occ = 0u8;
                if yl > cell.y{ ao_occ += 1; }
                if yr > cell.y{ ao_occ += 1; }
                if yu > cell.y{ ao_occ += 1; }
                if yd > cell.y{ ao_occ += 1; }
                let ao = 1.0 - (ao_occ as f32) * 0.055;
                factor *= shadow * ao;
            }
            let mut top_rgb = shade_rgb(vis.rgb, (factor * 1.04).min(1.18));
            if use_water && cell.d > 0 && vis.is_water{ top_rgb = apply_water_depth(top_rgb, cell.d); }
            if use_contours{
                let band = cell.y.div_euclid(8);
                if (cr.valid && cr.y.div_euclid(8) != band) || (cd.valid && cd.y.div_euclid(8) != band){ top_rgb = shade_rgb(top_rgb, 0.72); }
            }
            let north_edge = if yu < cell.y{ shade_rgb(top_rgb, 1.14) }else{ top_rgb };
            let px0 = lx * 2;
            let py0 = lz * 2;
            if py0 >= 0 && (py0 as usize) + 1 < TILE_25D_PIXELS{
                let r0 = (py0 as usize) * TILE_25D_PIXELS;
                let r1 = ((py0 + 1) as usize) * TILE_25D_PIXELS;
                for dx in 0..2usize{
                    let o0 = (r0 + px0 + dx) * 4;
                    rgba[o0] = north_edge[0]; rgba[o0 + 1] = north_edge[1]; rgba[o0 + 2] = north_edge[2]; rgba[o0 + 3] = 255;
                    let o1 = (r1 + px0 + dx) * 4;
                    rgba[o1] = top_rgb[0]; rgba[o1 + 1] = top_rgb[1]; rgba[o1 + 2] = top_rgb[2]; rgba[o1 + 3] = 255;
                }
            }
            let drop_s = if cd.valid{ (cell.y - cd.y).max(0) }else{ 2 };
            if drop_s > 0 && !vis.is_water{
                let wall_px = ((drop_s as i32) * 2).min(14);
                let lip_rgb = shade_rgb(vis.rgb, factor * 0.72);
                let wall_base = shade_rgb(vis.side_rgb, factor * 0.56);
                for dy in 0..wall_px{
                    let wy = py0 + 2 + dy;
                    if wy < 0 || (wy as usize) >= TILE_25D_PIXELS{ continue; }
                    let shade_row = if dy == 0{ lip_rgb }else{ shade_rgb(wall_base, (1.0 - (dy as f32) * 0.025).max(0.62)) };
                    let row = (wy as usize) * TILE_25D_PIXELS;
                    for dx in 0..2usize{
                        let o = (row + px0 + dx) * 4;
                        rgba[o] = shade_row[0]; rgba[o + 1] = shade_row[1]; rgba[o + 2] = shade_row[2]; rgba[o + 3] = 255;
                    }
                }
            }
        }
    }
    encode_rgba_png(&rgba, TILE_25D_PIXELS as u32, TILE_25D_PIXELS as u32)
}

pub fn compute_iso_manifest(chunks: &DashMap<(i32, i32), ChunkData>, rot: u8) -> Vec<(i32, i32)>{
    let mut set: HashSet<(i32, i32)> = HashSet::new();
    for entry in chunks.iter(){
        let (cx, cz) = *entry.key();
        let ch = entry.value();
        let mut min_y = i16::MAX;
        let mut max_y = i16::MIN;
        for i in 0..256usize{
            if ch.ids[i] == 0 && ch.ys[i] == 0 && ch.ds[i] == 0{ continue; }
            if ch.ys[i] < min_y{ min_y = ch.ys[i]; }
            if ch.ys[i] > max_y{ max_y = ch.ys[i]; }
        }
        if min_y > max_y{ continue; }
        let corners = [(cx * 16, cz * 16), (cx * 16 + 15, cz * 16), (cx * 16, cz * 16 + 15), (cx * 16 + 15, cz * 16 + 15)];
        let mut ix_min = i32::MAX;
        let mut ix_max = i32::MIN;
        let mut iy_min = i32::MAX;
        let mut iy_max = i32::MIN;
        for (wx, wz) in corners{
            let (u, v) = rot_world_to_uv(wx, wz, rot);
            let ix = (u - v) * 2;
            let iy_top = (u + v) - ((max_y as i32) - ISO_BASE_Y) * 2 - 4;
            let iy_bot = (u + v) - ((min_y as i32) - ISO_BASE_Y) * 2 + 24;
            if ix - 4 < ix_min{ ix_min = ix - 4; }
            if ix + 4 > ix_max{ ix_max = ix + 4; }
            if iy_top < iy_min{ iy_min = iy_top; }
            if iy_bot > iy_max{ iy_max = iy_bot; }
        }
        for itx in ix_min.div_euclid(256)..=ix_max.div_euclid(256){
            for itz in iy_min.div_euclid(256)..=iy_max.div_euclid(256){
                set.insert((itx, itz));
            }
        }
    }
    let mut list: Vec<(i32, i32)> = set.into_iter().collect();
    list.sort();
    list
}

fn sample_world(chunks: &HashMap<(i32, i32), ChunkData>, wx: i32, wz: i32) -> SampleCell{
    let cx = wx.div_euclid(16);
    let cz = wz.div_euclid(16);
    let Some(ch) = chunks.get(&(cx, cz)) else { return SampleCell{ valid: false, id: 0, y: 0, d: 0 }; };
    let rx = wx.rem_euclid(16) as usize;
    let rz = wz.rem_euclid(16) as usize;
    let idx = (rx << 4) | rz;
    let id = ch.ids[idx];
    let y = ch.ys[idx];
    let d = ch.ds[idx];
    if id == 0 && y == 0 && d == 0{ return SampleCell{ valid: false, id: 0, y: 0, d: 0 }; }
    SampleCell{ valid: true, id, y, d }
}

fn put_px(rgba: &mut [u8], x: i32, y: i32, rgb: [u8; 3]){
    if x < 0 || y < 0 || x >= (TILE_PIXELS as i32) || y >= (TILE_PIXELS as i32){ return; }
    let off = ((y as usize) * TILE_PIXELS + (x as usize)) * 4;
    rgba[off] = rgb[0];
    rgba[off + 1] = rgb[1];
    rgba[off + 2] = rgb[2];
    rgba[off + 3] = 255;
}

fn render_iso_3d(chunks: &DashMap<(i32, i32), ChunkData>, palette: &DashMap<u16, String>, itx: i32, itz: i32, rot: u8, use_hillshade: bool, use_contours: bool, use_water: bool) -> Option<Vec<u8>>{
    let x0 = itx * (TILE_PIXELS as i32);
    let y0 = itz * (TILE_PIXELS as i32);
    let x1 = x0 + (TILE_PIXELS as i32);
    let y1 = y0 + (TILE_PIXELS as i32);
    let d_min = (x0 / 2) - 4;
    let d_max = (x1 / 2) + 4;
    let mut local_chunks: HashMap<(i32, i32), ChunkData> = HashMap::new();
    let mut s_min = i32::MAX;
    let mut s_max = i32::MIN;
    for entry in chunks.iter(){
        let (cx, cz) = *entry.key();
        let corners = [(cx * 16, cz * 16), (cx * 16 + 15, cz * 16), (cx * 16, cz * 16 + 15), (cx * 16 + 15, cz * 16 + 15)];
        let mut c_dmin = i32::MAX;
        let mut c_dmax = i32::MIN;
        let mut c_smin = i32::MAX;
        let mut c_smax = i32::MIN;
        for (wx, wz) in corners{
            let (u, v) = rot_world_to_uv(wx, wz, rot);
            let d = u - v;
            let s = u + v;
            if d < c_dmin{ c_dmin = d; }
            if d > c_dmax{ c_dmax = d; }
            if s < c_smin{ c_smin = s; }
            if s > c_smax{ c_smax = s; }
        }
        if c_dmax < d_min - 18 || c_dmin > d_max + 18{ continue; }
        if c_smax < y0 - 300 || c_smin > y1 + 560{ continue; }
        if c_smin < s_min{ s_min = c_smin; }
        if c_smax > s_max{ s_max = c_smax; }
        local_chunks.insert((cx, cz), entry.value().clone());
    }
    if local_chunks.is_empty() || s_min > s_max{ return None; }
    let mut vis_cache: HashMap<u16, BlockVisual> = HashMap::new();
    let mut rgba = vec![0u8; TILE_PIXELS * TILE_PIXELS * 4];
    let mut painted = false;
    for s in s_min..=s_max{
        let start_d = if (d_min & 1) == (s & 1){ d_min }else{ d_min + 1 };
        let mut d = start_d;
        while d <= d_max{
            let u = (s + d) >> 1;
            let v = (s - d) >> 1;
            let (wx, wz) = rot_uv_to_world(u, v, rot);
            let cell = sample_world(&local_chunks, wx, wz);
            if cell.valid{
                let px = (d * 2) - x0;
                let py = s - ((cell.y as i32) - ISO_BASE_Y) * 2 - y0;
                if px >= -4 && px <= (TILE_PIXELS as i32) + 4 && py >= -64 && py <= (TILE_PIXELS as i32) + 8{
                    let vis = *vis_cache.entry(cell.id).or_insert_with(|| resolve_block_visual(cell.id, palette));
                    let (wlx, wlz) = rot_uv_to_world(u - 1, v, rot);
                    let (wrx, wrz) = rot_uv_to_world(u + 1, v, rot);
                    let (wux, wuz) = rot_uv_to_world(u, v - 1, rot);
                    let (wdx, wdz) = rot_uv_to_world(u, v + 1, rot);
                    let c_back_l = sample_world(&local_chunks, wlx, wlz);
                    let c_front_r = sample_world(&local_chunks, wrx, wrz);
                    let c_back_r = sample_world(&local_chunks, wux, wuz);
                    let c_front_l = sample_world(&local_chunks, wdx, wdz);
                    let mut top_factor = 1.05_f32;
                    if use_hillshade{
                        let mut shadow = 1.0_f32;
                        for step in 1..=12i32{
                            let (sx, sz) = rot_uv_to_world(u - step, v - step, rot);
                            let sc = sample_world(&local_chunks, sx, sz);
                            if sc.valid && (sc.y as f32) > (cell.y as f32) + (step as f32) * 1.1{
                                shadow = 0.65;
                                break;
                            }
                        }
                        let mut occ = 0u8;
                        if c_back_l.valid && c_back_l.y > cell.y{ occ += 1; }
                        if c_back_r.valid && c_back_r.y > cell.y{ occ += 1; }
                        top_factor = shadow * (1.0 - (occ as f32) * 0.08) * 1.06;
                    }
                    let mut top_rgb = shade_rgb(vis.rgb, top_factor);
                    if use_water && cell.d > 0 && vis.is_water{ top_rgb = apply_water_depth(top_rgb, cell.d); }
                    if use_contours{
                        let band = cell.y.div_euclid(8);
                        if (c_front_r.valid && c_front_r.y.div_euclid(8) != band) || (c_front_l.valid && c_front_l.y.div_euclid(8) != band){ top_rgb = shade_rgb(top_rgb, 0.78); }
                    }
                    let drop_l = if c_front_l.valid{ (cell.y - c_front_l.y).max(0) }else{ 3 };
                    let drop_r = if c_front_r.valid{ (cell.y - c_front_r.y).max(0) }else{ 3 };
                    let wall_l = ((drop_l as i32) * 2).clamp(2, 48);
                    let wall_r = ((drop_r as i32) * 2).clamp(2, 48);
                    let lip_l = shade_rgb(vis.rgb, top_factor * 0.78);
                    let side_l = shade_rgb(vis.side_rgb, top_factor * 0.72);
                    let lip_r = shade_rgb(vis.rgb, top_factor * 0.58);
                    let side_r = shade_rgb(vis.side_rgb, top_factor * 0.52);
                    for dy in 0..wall_l{
                        let col = if dy == 0{ lip_l }else{ shade_rgb(side_l, (1.0 - (dy as f32) * 0.012).max(0.68)) };
                        put_px(&mut rgba, px - 2, py + 1 + dy, col);
                        put_px(&mut rgba, px - 1, py + 2 + dy, col);
                    }
                    for dy in 0..wall_r{
                        let col = if dy == 0{ lip_r }else{ shade_rgb(side_r, (1.0 - (dy as f32) * 0.012).max(0.65)) };
                        put_px(&mut rgba, px, py + 2 + dy, col);
                        put_px(&mut rgba, px + 1, py + 1 + dy, col);
                    }
                    put_px(&mut rgba, px - 1, py, top_rgb);
                    put_px(&mut rgba, px, py, top_rgb);
                    put_px(&mut rgba, px - 2, py + 1, top_rgb);
                    put_px(&mut rgba, px - 1, py + 1, top_rgb);
                    put_px(&mut rgba, px, py + 1, top_rgb);
                    put_px(&mut rgba, px + 1, py + 1, top_rgb);
                    painted = true;
                }
            }
            d += 2;
        }
    }
    if !painted{ return None; }
    encode_rgba_png(&rgba, TILE_PIXELS as u32, TILE_PIXELS as u32)
}

pub fn raycast_iso_block(chunks: &DashMap<(i32, i32), ChunkData>, ix: f64, iy: f64, rot: u8) -> Option<(i32, i32, i16, u8, u16)>{
    let d_center = (ix / 2.0).round() as i32;
    let iy_i = iy.round() as i32;
    let mut side_hit: Option<(i32, i32, i16, u8, u16)> = None;
    for y_probe in (-64..=320).rev(){
        for dy_off in [0i32, -1i32]{
            let s = (iy_i + dy_off) + (y_probe - ISO_BASE_Y) * 2;
            let d = if (d_center & 1) == (s & 1){ d_center }else{ d_center - 1 };
            let u = (s + d) >> 1;
            let v = (s - d) >> 1;
            let (wx, wz) = rot_uv_to_world(u, v, rot & 3);
            let cx = wx.div_euclid(16);
            let cz = wz.div_euclid(16);
            let Some(ch) = chunks.get(&(cx, cz)) else { continue; };
            let rx = wx.rem_euclid(16) as usize;
            let rz = wz.rem_euclid(16) as usize;
            let idx = (rx << 4) | rz;
            let id = ch.ids[idx];
            let cy = ch.ys[idx];
            let cd = ch.ds[idx];
            if id == 0 && cy == 0 && cd == 0{ continue; }
            if (cy as i32) == y_probe{ return Some((wx, wz, cy, cd, id)); }
            if side_hit.is_none() && (cy as i32) > y_probe && (cy as i32) - y_probe <= 24{ side_hit = Some((wx, wz, cy, cd, id)); }
        }
    }
    side_hit
}
