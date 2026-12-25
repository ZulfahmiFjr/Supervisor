use crate::protocol::ChunkData;
use dashmap::DashMap;

pub const TILE_CHUNKS: i32 = 16;
pub const TILE_PIXELS: usize = 256;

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

pub fn resolve_block_color(id: u16, palette: &DashMap<u16, String>) -> ([u8; 3], bool){
    if let Some(entry) = palette.get(&id){
        let lower = entry.value().to_lowercase();
        let is_water = id == 8 || id == 9 || lower.contains("water") || lower.contains("liquid");
        for (kw, rgb) in COLOR_KEYWORDS{
            if lower.contains(kw){ return (*rgb, is_water); }
        }
        if let Some(rgb) = legacy_id_rgb(id){ return (rgb, is_water); }
        return (hash_rgb(&lower), is_water);
    }
    let is_water = id == 8 || id == 9;
    (legacy_id_rgb(id).unwrap_or([75, 85, 99]), is_water)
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

pub fn render_tile_png(chunks: &DashMap<(i32, i32), ChunkData>, palette: &DashMap<u16, String>, tx: i32, tz: i32, use_hillshade: bool, use_contours: bool, use_water: bool) -> Option<Vec<u8>>{
    let mut rgba = vec![0u8; TILE_PIXELS * TILE_PIXELS * 4];
    let mut painted = false;
    let base_cx = tx * TILE_CHUNKS;
    let base_cz = tz * TILE_CHUNKS;
    for rcx in 0..TILE_CHUNKS{
        for rcz in 0..TILE_CHUNKS{
            let Some(ch) = chunks.get(&(base_cx + rcx, base_cz + rcz)) else { continue; };
            painted = true;
            let px_base = (rcx as usize) * 16;
            let pz_base = (rcz as usize) * 16;
            for x in 0..16usize{
                let xl = if x > 0{ x - 1 }else{ 0 };
                let xr = if x < 15{ x + 1 }else{ 15 };
                for z in 0..16usize{
                    let idx = (x << 4) | z;
                    let id = ch.ids[idx];
                    let y = ch.ys[idx];
                    let depth = ch.ds[idx];
                    if id == 0 && y == 0 && depth == 0{ continue; }
                    let (rgb, is_water) = resolve_block_color(id, palette);
                    let shade = if use_hillshade{
                        let zu = if z > 0{ z - 1 }else{ 0 };
                        let zd = if z < 15{ z + 1 }else{ 15 };
                        hillshade(ch.ys[(xl << 4) | z], ch.ys[(xr << 4) | z], ch.ys[(x << 4) | zu], ch.ys[(x << 4) | zd])
                    }else{
                        1.0
                    };
                    let mut r = ((rgb[0] as f32) * shade).round().clamp(0.0, 255.0) as u8;
                    let mut g = ((rgb[1] as f32) * shade).round().clamp(0.0, 255.0) as u8;
                    let mut b = ((rgb[2] as f32) * shade).round().clamp(0.0, 255.0) as u8;
                    if use_water && depth > 0 && is_water{
                        let ratio = ((depth as f32) / 15.0).clamp(0.0, 1.0);
                        let dark = 1.0 - (ratio * 0.45);
                        r = ((r as f32) * dark).round().clamp(0.0, 255.0) as u8;
                        g = ((g as f32) * dark + 80.0 * ratio * 0.22).round().clamp(0.0, 255.0) as u8;
                        b = ((b as f32) * dark + 200.0 * ratio * 0.22).round().clamp(0.0, 255.0) as u8;
                    }
                    if use_contours{
                        let hr = ch.ys[(xr << 4) | z];
                        let hd = ch.ys[(x << 4) | if z < 15{ z + 1 }else{ 15 }];
                        let band = y.div_euclid(8);
                        if hr.div_euclid(8) != band || hd.div_euclid(8) != band{
                            r = ((r as f32) * 0.65).round() as u8;
                            g = ((g as f32) * 0.65).round() as u8;
                            b = ((b as f32) * 0.65).round() as u8;
                        }
                    }
                    let off = ((pz_base + z) * TILE_PIXELS + (px_base + x)) * 4;
                    rgba[off] = r;
                    rgba[off + 1] = g;
                    rgba[off + 2] = b;
                    rgba[off + 3] = 255;
                }
            }
        }
    }
    if !painted{ return None; }
    let mut out = Vec::with_capacity(8192);
    let mut enc = png::Encoder::new(&mut out, TILE_PIXELS as u32, TILE_PIXELS as u32);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.set_compression(png::Compression::Fast);
    let mut writer = enc.write_header().ok()?;
    writer.write_image_data(&rgba).ok()?;
    drop(writer);
    Some(out)
}
