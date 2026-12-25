import { MathUtils } from '../utils/MathUtils.js';

const LEGACY_ID_COLORS = { 1: [112, 112, 112], 2: [93, 168, 72], 3: [134, 96, 67], 4: [122, 122, 122], 5: [162, 130, 78], 7: [54, 54, 54], 8: [40, 96, 209], 9: [40, 96, 209], 10: [224, 96, 32], 11: [224, 96, 32], 12: [219, 207, 160], 13: [138, 134, 130], 17: [108, 84, 54], 18: [58, 128, 52], 24: [216, 202, 152], 31: [86, 156, 66], 45: [152, 90, 72], 49: [28, 22, 42], 78: [236, 242, 246], 79: [152, 196, 245], 80: [240, 246, 250], 82: [158, 164, 176], 87: [112, 42, 42], 88: [84, 64, 52], 110: [118, 102, 118], 121: [219, 214, 156], 159: [152, 94, 68], 161: [52, 116, 48], 174: [142, 184, 242], 175: [86, 156, 66] };
const COLOR_KEYWORDS = [
    ["water", [38, 98, 214]], ["kelp", [36, 104, 182]], ["seagrass", [40, 114, 178]],
    ["lava", [232, 92, 34]], ["magma", [164, 62, 32]],
    ["blue_ice", [116, 168, 248]], ["packed_ice", [140, 182, 244]], ["ice", [158, 202, 248]],
    ["snow", [238, 244, 248]], ["powder_snow", [244, 248, 252]],
    ["cherry_leaves", [236, 166, 196]], ["azalea", [92, 146, 64]], ["mangrove_leaves", [72, 118, 52]], ["spruce_leaves", [54, 96, 62]], ["birch_leaves", [102, 144, 72]], ["dark_oak_leaves", [48, 96, 42]], ["leaves", [62, 134, 54]], ["leaf", [62, 134, 54]],
    ["moss", [98, 138, 52]], ["grass_path", [158, 134, 82]], ["dirt_path", [158, 134, 82]], ["farmland", [112, 74, 46]], ["grass", [96, 168, 72]], ["fern", [82, 146, 64]], ["vine", [66, 128, 52]], ["lily_pad", [58, 126, 52]], ["bamboo", [116, 166, 54]], ["cactus", [74, 128, 56]], ["sugar_cane", [136, 186, 92]],
    ["podzol", [116, 86, 50]], ["mycelium", [126, 108, 120]], ["mud", [66, 60, 62]], ["coarse_dirt", [122, 86, 58]], ["dirt", [134, 96, 67]],
    ["red_sandstone", [186, 98, 46]], ["red_sand", [198, 108, 48]], ["sandstone", [214, 200, 148]], ["sand", [224, 212, 164]], ["gravel", [138, 134, 130]], ["clay", [158, 164, 176]],
    ["deepslate", [76, 78, 84]], ["blackstone", [46, 42, 50]], ["basalt", [82, 82, 88]], ["obsidian", [30, 22, 46]], ["bedrock", [54, 54, 54]], ["granite", [152, 108, 90]], ["diorite", [186, 186, 188]], ["andesite", [132, 134, 136]], ["calcite", [222, 222, 216]], ["tuff", [108, 110, 102]], ["cobblestone", [122, 122, 122]], ["stone_brick", [120, 120, 122]], ["stone", [116, 118, 122]],
    ["cherry_plank", [226, 176, 172]], ["cherry_log", [74, 46, 56]], ["birch", [206, 194, 152]], ["spruce", [108, 82, 52]], ["dark_oak", [74, 52, 34]], ["acacia", [172, 96, 56]], ["jungle", [162, 116, 82]], ["mangrove", [120, 56, 54]], ["oak", [162, 130, 78]], ["plank", [162, 130, 78]], ["log", [110, 86, 58]], ["wood", [126, 98, 66]], ["fence", [148, 116, 74]], ["slab", [134, 126, 116]], ["stairs", [134, 126, 116]],
    ["prismarine", [96, 156, 148]], ["copper", [184, 106, 78]], ["amethyst", [146, 102, 198]], ["quartz", [232, 226, 218]], ["brick", [152, 92, 74]], ["iron", [200, 204, 208]], ["gold", [236, 196, 62]], ["diamond", [86, 214, 210]], ["emerald", [58, 198, 108]], ["redstone", [186, 46, 40]], ["lapis", [46, 84, 176]], ["coal", [68, 68, 72]],
    ["netherrack", [112, 42, 42]], ["crimson", [138, 42, 62]], ["warped", [42, 128, 122]], ["soul_sand", [84, 64, 52]], ["soul_soil", [76, 58, 48]], ["glowstone", [226, 186, 104]], ["end_stone", [218, 214, 156]], ["purpur", [168, 122, 168]],
    ["wheat", [198, 172, 78]], ["carrot", [94, 154, 62]], ["potato", [94, 154, 62]], ["melon", [126, 164, 48]], ["pumpkin", [204, 122, 34]], ["hay", [196, 164, 56]],
    ["red_", [176, 52, 48]], ["orange_", [224, 124, 42]], ["yellow_", [232, 206, 64]], ["lime_", [124, 196, 48]], ["green_", [76, 124, 46]], ["cyan_", [44, 138, 148]], ["light_blue_", [102, 176, 224]], ["blue_", [54, 82, 176]], ["purple_", [128, 62, 176]], ["magenta_", [186, 76, 168]], ["pink_", [232, 142, 174]], ["white_", [234, 236, 238]], ["light_gray_", [162, 164, 166]], ["gray_", [84, 88, 94]], ["black_", [36, 38, 44]], ["brown_", [116, 78, 52]],
    ["terracotta", [154, 96, 72]], ["concrete", [148, 152, 158]], ["wool", [216, 218, 222]], ["glass", [176, 210, 224]], ["lantern", [232, 184, 92]], ["torch", [238, 196, 98]], ["rail", [142, 136, 128]], ["flower", [218, 112, 138]], ["poppy", [206, 58, 54]], ["dandelion", [236, 212, 62]]
];

export class BlockPainter{

    constructor(){
        this.blockColorMap = {};
        this.fallbackRgb = [75, 85, 99];
        this.idToName = new Map();
        this.colorCache = new Map();
        this.waterIds = new Set([8, 9]);
        this.sun = this._normalize3(-1, 1, 1);
        this.hillStrength = 1.0;
        this.ambient = 0.6;
        this.hillshadeEnabled = true;
        this.contourEnabled = true;
        this.waterDepthEnabled = true;
    }

    ingestPalette(palette){
        if(!palette || typeof palette !== 'object') return;
        for(const [idStr, rawName] of Object.entries(palette)){
            const id = Number(idStr);
            if(!Number.isFinite(id)) continue;
            const name = String(rawName);
            if(this.idToName.get(id) !== name){
                this.idToName.set(id, name);
                this.colorCache.delete(id);
                const lower = name.toLowerCase();
                if(lower.includes('water') || lower.includes('flowing_water') || lower.includes('liquid')) this.waterIds.add(id);
            }
        }
    }

    getBlockName(blockId){
        const id = Number(blockId);
        const name = this.idToName.get(id);
        if(name) return name.replace(/^minecraft:/i, '');
        return `block#${blockId}`;
    }

    getBlockRgb(blockId){
        const id = Number(blockId);
        const cached = this.colorCache.get(id);
        if(cached) return cached;
        let rgb = null;
        const manual = this.blockColorMap[String(blockId)];
        if(manual !== undefined) rgb = Array.isArray(manual) ? manual : this._hexToRgbArr(manual);
        if(!rgb){
            const name = this.idToName.get(id);
            if(name) rgb = this._autoRgbByName(name.toLowerCase());
        }
        if(!rgb && LEGACY_ID_COLORS[id]) rgb = LEGACY_ID_COLORS[id];
        if(!rgb){
            const name = this.idToName.get(id);
            rgb = name ? this._hashFallbackRgb(name) : this.fallbackRgb;
        }
        this.colorCache.set(id, rgb);
        return rgb;
    }

    paintChunkToImageData(bufData, bufWidth, pixelX, pixelZ, chunk, blockRes = 1){
        if(chunk.palette) this.ingestPalette(chunk.palette);
        const isCompact = Boolean(chunk.ids && chunk.ys && chunk.ds);
        const height = isCompact ? chunk.ys : new Int16Array(256);
        if(!isCompact){
            for(let x = 0; x < 16; x++){
                const col = chunk.layer?.[x];
                for(let z = 0; z < 16; z++) height[(x << 4) | z] = col?.[z]?.y ?? 0;
            }
        }
        const step = 8;
        for(let x = 0; x < 16; x++){
            const col = isCompact ? null : chunk.layer?.[x];
            if(!isCompact && !col) continue;
            const xL = x > 0 ? x - 1 : 0;
            const xR = x < 15 ? x + 1 : 15;
            for(let z = 0; z < 16; z++){
                const idx = (x << 4) | z;
                let blockId = 0;
                let y = 0;
                let depth = 0;
                if(isCompact){
                    blockId = chunk.ids[idx];
                    y = chunk.ys[idx];
                    depth = chunk.ds[idx];
                    if(blockId === 0 && y === 0 && depth === 0) continue;
                }else{
                    const cell = col[z];
                    if(!cell) continue;
                    blockId = cell.id;
                    y = cell.y ?? 0;
                    depth = cell.d || 0;
                }
                const rgb = this.getBlockRgb(blockId);
                let shade = 1;
                if(this.hillshadeEnabled){
                    const zU = z > 0 ? z - 1 : 0;
                    const zD = z < 15 ? z + 1 : 15;
                    shade = this.hillshade(height[(xL << 4) | z], height[(xR << 4) | z], height[(x << 4) | zU], height[(x << 4) | zD]);
                }
                let r = MathUtils.clamp(Math.round(rgb[0] * shade), 0, 255);
                let g = MathUtils.clamp(Math.round(rgb[1] * shade), 0, 255);
                let b = MathUtils.clamp(Math.round(rgb[2] * shade), 0, 255);
                if(this.waterDepthEnabled && depth > 0 && this.waterIds.has(Number(blockId))){
                    const ratio = MathUtils.clamp(depth / 15, 0, 1);
                    const dark = 1 - (ratio * 0.45);
                    r = Math.round(r * dark);
                    g = Math.round(g * dark + 80 * ratio * 0.22);
                    b = Math.round(b * dark + 200 * ratio * 0.22);
                }
                if(this.contourEnabled){
                    const hR = height[(xR << 4) | z];
                    const hD = height[(x << 4) | (z < 15 ? z + 1 : 15)];
                    const band = Math.floor(y / step);
                    if(Math.floor(hR / step) !== band || Math.floor(hD / step) !== band){
                        r = Math.round(r * 0.65);
                        g = Math.round(g * 0.65);
                        b = Math.round(b * 0.65);
                    }
                }
                const baseX = pixelX + (x * blockRes);
                const baseZ = pixelZ + (z * blockRes);
                for(let dz = 0; dz < blockRes; dz++){
                    const rowOff = ((baseZ + dz) * bufWidth + baseX) * 4;
                    for(let dx = 0; dx < blockRes; dx++){
                        const p = rowOff + (dx * 4);
                        bufData[p] = r;
                        bufData[p + 1] = g;
                        bufData[p + 2] = b;
                        bufData[p + 3] = 255;
                    }
                }
            }
        }
    }

    hillshade(hL, hR, hU, hD){
        const dx = (hR - hL) * this.hillStrength;
        const dz = (hD - hU) * this.hillStrength;
        const n = this._normalize3(-dx, 2, -dz);
        const d = MathUtils.clamp((n.x * this.sun.x) + (n.y * this.sun.y) + (n.z * this.sun.z), 0, 1);
        return this.ambient + (1 - this.ambient) * d;
    }

    _autoRgbByName(nameLower){
        for(let i = 0; i < COLOR_KEYWORDS.length; i++){
            if(nameLower.includes(COLOR_KEYWORDS[i][0])) return COLOR_KEYWORDS[i][1];
        }
        return null;
    }

    _hashFallbackRgb(name){
        let h = 2166136261;
        for(let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
        const r = 90 + (h & 0x3f);
        const g = 90 + ((h >> 6) & 0x3f);
        const b = 90 + ((h >> 12) & 0x3f);
        return [r, g, b];
    }

    _hexToRgbArr(hex){
        const h = String(hex).replace('#', '');
        const full = h.length === 3 ? h.split('').map((ch) => ch + ch).join('') : h;
        const v = parseInt(full, 16) || 0;
        return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    }

    _normalize3(x, y, z){
        const len = Math.hypot(x, y, z) || 1;
        return { x: x / len, y: y / len, z: z / len };
    }
}
