use crate::protocol::{decode_disk_world_gz, encode_disk_world_gz, ChunkData};
use crate::tile::{compute_iso_manifest, raycast_iso_block, render_tile_png, RenderMode, TILE_CHUNKS};
use dashmap::DashMap;
use serde_json::{json, Value};
use std::collections::{HashSet, VecDeque};
use std::env;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};
use subtle::ConstantTimeEq;
use tokio::sync::mpsc::UnboundedSender;

#[derive(Clone)]
pub enum WsOut{
    Text(String),
    #[allow(dead_code)]
    Binary(Vec<u8>),
    Close,
}

#[derive(Clone)]
pub struct ViewerHandle{
    #[allow(dead_code)]
    pub id: u64,
    pub tx: UnboundedSender<WsOut>,
    pub authed: bool,
    pub role: String,
    pub world: String,
    pub name: String,
}

#[derive(Clone)]
pub struct ServerHandle{
    pub id: u64,
    pub name: String,
    pub tx: UnboundedSender<WsOut>,
}

pub struct WorldState{
    pub chunks: DashMap<(i32, i32), ChunkData>,
    pub tile_revs: DashMap<(i32, i32), u64>,
    pub world_rev: AtomicU64,
    pub dirty: AtomicBool,
}

impl WorldState{

    pub fn new() -> Self{
        Self{ chunks: DashMap::new(), tile_revs: DashMap::new(), world_rev: AtomicU64::new(1), dirty: AtomicBool::new(false) }
    }

    pub fn tile_manifest(&self) -> Vec<Value>{
        let mut list: Vec<Value> = self.tile_revs.iter().map(|e| json!({ "tx": e.key().0, "tz": e.key().1, "rev": *e.value() })).collect();
        list.sort_by_key(|v| (v["tx"].as_i64().unwrap_or(0), v["tz"].as_i64().unwrap_or(0)));
        list
    }

    pub fn center_coords(&self) -> Option<Value>{
        let mut sum_x: i64 = 0;
        let mut sum_z: i64 = 0;
        let mut sum_y: i64 = 0;
        let mut count: i64 = 0;
        for entry in self.chunks.iter(){
            let (cx, cz) = *entry.key();
            let ch = entry.value();
            sum_x += (cx as i64) * 16 + 8;
            sum_z += (cz as i64) * 16 + 8;
            sum_y += ch.ys[136] as i64;
            count += 1;
        }
        if count == 0{ return None; }
        Some(json!({ "x": sum_x / count, "z": sum_z / count, "y": sum_y / count }))
    }
}

pub struct Config{
    pub web_port: u16,
    pub ws_port: u16,
    pub bind_host: String,
    pub public_host: Option<String>,
    pub public_ws_url: Option<String>,
    pub server_token: String,
    pub viewer_token: String,
    pub admin_token: String,
    pub cache_dir: PathBuf,
    pub dist_dir: PathBuf,
    pub max_log_history: usize,
    pub autosave_ms: u64,
}

impl Config{

    pub fn from_env() -> Self{
        let web_port = env::var("ATLAS_WEB_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(8080);
        let ws_port = env::var("ATLAS_WS_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(27095);
        let bind_host = env::var("ATLAS_BIND_HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
        let public_host = env::var("ATLAS_HOST").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let public_ws_url = env::var("ATLAS_WS_URL").ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let server_token = env::var("ATLAS_SERVER_TOKEN").unwrap_or_default().trim().to_string();
        let viewer_token = env::var("ATLAS_VIEWER_TOKEN").unwrap_or_default().trim().to_string();
        let admin_token = env::var("ATLAS_ADMIN_TOKEN").unwrap_or_default().trim().to_string();
        let cwd = env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        let cache_dir = env::var("ATLAS_CACHE_DIR").ok().map(PathBuf::from).unwrap_or_else(|| cwd.join("cache").join("map"));
        let dist_dir = env::var("ATLAS_DIST_DIR").ok().map(PathBuf::from).unwrap_or_else(|| cwd.join("dist"));
        let max_log_history = env::var("ATLAS_LOG_HISTORY").ok().and_then(|v| v.parse::<usize>().ok()).unwrap_or(120).max(10);
        let autosave_ms = env::var("ATLAS_AUTOSAVE_MS").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(300_000).max(5_000);
        Self{ web_port, ws_port, bind_host, public_host, public_ws_url, server_token, viewer_token, admin_token, cache_dir, dist_dir, max_log_history, autosave_ms }
    }
}

pub struct AppState{
    pub cfg: Config,
    pub next_conn_id: AtomicU64,
    pub worlds: DashMap<String, Arc<WorldState>>,
    pub palette: DashMap<u16, String>,
    pub tile_cache: DashMap<(String, i32, i32, u64, u8, u8, u8), Vec<u8>>,
    pub players: DashMap<i64, Value>,
    pub viewers: DashMap<u64, ViewerHandle>,
    pub server_client: RwLock<Option<ServerHandle>>,
    pub last_server_info: RwLock<Option<Value>>,
    pub log_history: RwLock<VecDeque<Value>>,
}

impl AppState{

    pub fn new(cfg: Config) -> Self{
        Self{ cfg, next_conn_id: AtomicU64::new(1), worlds: DashMap::new(), palette: DashMap::new(), tile_cache: DashMap::new(), players: DashMap::new(), viewers: DashMap::new(), server_client: RwLock::new(None), last_server_info: RwLock::new(None), log_history: RwLock::new(VecDeque::new()) }
    }

    pub fn now_ms() -> u64{
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
    }

    pub fn tokens_equal(a: &str, b: &str) -> bool{
        let ba = a.as_bytes();
        let bb = b.as_bytes();
        if ba.len() != bb.len(){ return false; }
        ba.ct_eq(bb).into()
    }

    pub fn sanitize_world_file(world_name: &str) -> String{
        let mut out = String::new();
        for ch in world_name.chars().take(80){
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '_' || ch == '-'{ out.push(ch); }
            else{ out.push('_'); }
        }
        while out.starts_with('.'){ out.remove(0); }
        if out.is_empty(){ out.push_str("world"); }
        if world_name.starts_with('.'){ out.insert(0, '_'); }
        out
    }

    pub fn resolve_static_path(&self, raw_path: &str) -> Option<PathBuf>{
        let decoded = percent_decode(raw_path)?;
        if decoded.contains('\0'){ return None; }
        let trimmed = decoded.trim_start_matches('/');
        let rel_str = if trimmed.is_empty(){ "index.html" }else{ trimmed };
        let mut rel = PathBuf::new();
        for comp in Path::new(rel_str).components(){
            match comp{
                Component::Normal(p) => rel.push(p),
                Component::CurDir => {},
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
            }
        }
        Some(self.cfg.dist_dir.join(rel))
    }

    pub fn ingest_palette(&self, entries: &[(u16, String)]) -> Vec<(u16, String)>{
        let mut added = Vec::new();
        for (id, name) in entries{
            let clean = name.trim();
            if clean.is_empty(){ continue; }
            let changed = self.palette.get(id).map(|v| v.value() != clean).unwrap_or(true);
            if changed{
                self.palette.insert(*id, clean.to_string());
                added.push((*id, clean.to_string()));
            }
        }
        added
    }

    pub fn get_or_create_world(&self, world_name: &str) -> (Arc<WorldState>, bool){
        let name = if world_name.trim().is_empty(){ "world".to_string() }else{ world_name.trim().to_string() };
        if let Some(existing) = self.worlds.get(&name){ return (existing.value().clone(), false); }
        let ws = Arc::new(WorldState::new());
        self.worlds.insert(name, ws.clone());
        (ws, true)
    }

    pub fn world_names(&self) -> Vec<String>{
        let mut names: Vec<String> = self.worlds.iter().map(|e| e.key().clone()).collect();
        names.sort();
        names
    }

    pub fn total_chunks(&self) -> usize{
        self.worlds.iter().map(|e| e.value().chunks.len()).sum()
    }

    pub fn upsert_chunks(&self, world_name: &str, chunks: Vec<ChunkData>) -> (String, usize, u64, Vec<Value>, bool){
        let clean = if world_name.trim().is_empty(){ "world".to_string() }else{ world_name.trim().to_string() };
        let (world, is_new) = self.get_or_create_world(&clean);
        let mut touched_tiles: HashSet<(i32, i32)> = HashSet::new();
        for ch in chunks{
            let tx = ch.x.div_euclid(TILE_CHUNKS);
            let tz = ch.z.div_euclid(TILE_CHUNKS);
            world.chunks.insert((ch.x, ch.z), ch);
            touched_tiles.insert((tx, tz));
        }
        world.dirty.store(true, Ordering::Relaxed);
        let world_rev = world.world_rev.fetch_add(1, Ordering::AcqRel) + 1;
        let mut dirty_tiles = Vec::with_capacity(touched_tiles.len());
        for (tx, tz) in touched_tiles{
            let mut rev_entry = world.tile_revs.entry((tx, tz)).or_insert(0);
            *rev_entry += 1;
            let rev = *rev_entry;
            drop(rev_entry);
            self.tile_cache.retain(|k, _| !(k.0 == clean && ((k.4 != RenderMode::Iso3D as u8 && k.1 == tx && k.2 == tz && k.3 < rev) || (k.4 == RenderMode::Iso3D as u8 && k.3 < world_rev))));
            dirty_tiles.push(json!({ "tx": tx, "tz": tz, "rev": rev }));
        }
        (clean, world.chunks.len(), world_rev, dirty_tiles, is_new)
    }

    pub fn tile_manifest_for(&self, world_name: &str, mode: RenderMode, rot: u8) -> (usize, u64, Vec<Value>, Option<Value>){
        let Some(world) = self.worlds.get(world_name).map(|e| e.value().clone()) else { return (0, 0, Vec::new(), None); };
        let total = world.chunks.len();
        let wrev = world.world_rev.load(Ordering::Acquire);
        let center = world.center_coords();
        if mode == RenderMode::Iso3D{
            let coords = compute_iso_manifest(&world.chunks, rot & 3);
            let tiles = coords.into_iter().map(|(tx, tz)| json!({ "tx": tx, "tz": tz, "rev": wrev })).collect();
            return (total, wrev, tiles, center);
        }
        (total, wrev, world.tile_manifest(), center)
    }

    pub fn render_or_get_tile(&self, world_name: &str, tx: i32, tz: i32, mode: RenderMode, rot: u8, hillshade: bool, contours: bool, water: bool) -> Option<Vec<u8>>{
        let world = self.worlds.get(world_name)?.value().clone();
        let rev = if mode == RenderMode::Iso3D{ world.world_rev.load(Ordering::Acquire) }else{ world.tile_revs.get(&(tx, tz)).map(|r| *r.value()).unwrap_or(0) };
        if rev == 0{ return None; }
        let style_bits = (if hillshade{ 1 }else{ 0 }) | (if contours{ 2 }else{ 0 }) | (if water{ 4 }else{ 0 });
        let r_key = if mode == RenderMode::Iso3D{ rot & 3 }else{ 0 };
        let key = (world_name.to_string(), tx, tz, rev, mode as u8, r_key, style_bits);
        if let Some(hit) = self.tile_cache.get(&key){ return Some(hit.value().clone()); }
        let png_bytes = render_tile_png(&world.chunks, &self.palette, tx, tz, mode, r_key, hillshade, contours, water)?;
        if self.tile_cache.len() > 3072{ self.tile_cache.clear(); }
        self.tile_cache.insert(key, png_bytes.clone());
        Some(png_bytes)
    }

    pub fn lookup_iso_block(&self, world_name: &str, ix: f64, iy: f64, rot: u8) -> Option<Value>{
        let world = self.worlds.get(world_name)?;
        let (wx, wz, y, d, id) = raycast_iso_block(&world.chunks, ix, iy, rot & 3)?;
        let cx = wx.div_euclid(16);
        let cz = wz.div_euclid(16);
        let block = self.palette.get(&id).map(|v| v.value().trim_start_matches("minecraft:").to_string()).unwrap_or_else(|| format!("block#{}", id));
        Some(json!({ "found": true, "world": world_name, "x": wx, "z": wz, "y": y, "d": d, "id": id, "block": block, "chunkX": cx, "chunkZ": cz }))
    }

    pub fn lookup_block(&self, world_name: &str, wx: i32, wz: i32) -> Option<Value>{
        let world = self.worlds.get(world_name)?;
        let cx = wx.div_euclid(16);
        let cz = wz.div_euclid(16);
        let ch = world.chunks.get(&(cx, cz))?;
        let rx = wx.rem_euclid(16) as usize;
        let rz = wz.rem_euclid(16) as usize;
        let idx = (rx << 4) | rz;
        let id = ch.ids[idx];
        let y = ch.ys[idx];
        let d = ch.ds[idx];
        let block = self.palette.get(&id).map(|v| v.value().trim_start_matches("minecraft:").to_string()).unwrap_or_else(|| format!("block#{}", id));
        Some(json!({ "found": true, "world": world_name, "x": wx, "z": wz, "y": y, "d": d, "id": id, "block": block, "chunkX": cx, "chunkZ": cz }))
    }

    pub fn push_log(&self, entry: Value){
        if let Ok(mut hist) = self.log_history.write(){
            hist.push_back(entry);
            while hist.len() > self.cfg.max_log_history{ hist.pop_front(); }
        }
    }

    pub fn server_connected(&self) -> (bool, String){
        self.server_client.read().ok().and_then(|g| g.as_ref().map(|s| (true, s.name.clone()))).unwrap_or((false, String::new()))
    }

    pub fn build_info_payload(&self) -> Value{
        let (connected, srv_name) = self.server_connected();
        let mut obj = self.last_server_info.read().ok().and_then(|g| g.clone()).and_then(|v| v.as_object().cloned()).unwrap_or_default();
        obj.insert("engine".to_string(), json!("rust"));
        obj.insert("binaryProtocol".to_string(), json!("SVB1"));
        obj.insert("tileEngine".to_string(), json!(true));
        obj.insert("serverName".to_string(), json!(srv_name));
        obj.insert("serverConnected".to_string(), json!(connected));
        obj.insert("viewers".to_string(), json!(self.viewers.len()));
        obj.insert("playersOnline".to_string(), json!(self.players.len()));
        obj.insert("worlds".to_string(), json!(self.world_names()));
        obj.insert("cachedChunks".to_string(), json!(self.total_chunks()));
        obj.insert("timestamp".to_string(), json!(Self::now_ms()));
        Value::Object(obj)
    }

    pub fn broadcast_json_to_viewers<F>(&self, packet: &Value, mut filter: F) where F: FnMut(&ViewerHandle) -> bool{
        let text = packet.to_string();
        for entry in self.viewers.iter(){
            let v = entry.value();
            if v.authed && filter(v){ let _ = v.tx.send(WsOut::Text(text.clone())); }
        }
    }

    pub fn load_cache(&self){
        if !self.cfg.cache_dir.exists(){ return; }
        println!("[Supervisor:Rust] Loading cached map data from {:?}...", self.cfg.cache_dir);
        let Ok(entries) = fs::read_dir(&self.cfg.cache_dir) else { return; };
        for entry in entries.flatten(){
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("bin"){ continue; }
            let fallback = path.file_stem().and_then(|s| s.to_str()).unwrap_or("world").to_string();
            let Ok(bytes) = fs::read(&path) else { continue; };
            if let Some(decoded) = decode_disk_world_gz(&bytes, &fallback){
                self.ingest_palette(&decoded.palette);
                let (world, _) = self.get_or_create_world(&decoded.world);
                let mut tiles = HashSet::new();
                for ch in decoded.chunks{
                    tiles.insert((ch.x.div_euclid(TILE_CHUNKS), ch.z.div_euclid(TILE_CHUNKS)));
                    world.chunks.insert((ch.x, ch.z), ch);
                }
                for (tx, tz) in tiles{ world.tile_revs.insert((tx, tz), 1); }
                println!("[Supervisor:Rust] [{}] Loaded {} chunks", decoded.world, world.chunks.len());
            }
        }
    }

    pub fn save_dirty_worlds(&self){
        let mut dirty_names = Vec::new();
        for entry in self.worlds.iter(){
            if entry.value().dirty.swap(false, Ordering::AcqRel){ dirty_names.push(entry.key().clone()); }
        }
        if dirty_names.is_empty(){ return; }
        if fs::create_dir_all(&self.cfg.cache_dir).is_err(){ return; }
        let pal_entries: Vec<(u16, String)> = self.palette.iter().map(|e| (*e.key(), e.value().clone())).collect();
        for wname in dirty_names{
            let Some(ws) = self.worlds.get(&wname).map(|e| e.value().clone()) else { continue; };
            let chunks: Vec<ChunkData> = ws.chunks.iter().map(|c| c.value().clone()).collect();
            if chunks.is_empty(){ continue; }
            let fname = format!("{}.bin", Self::sanitize_world_file(&wname));
            let full_path = self.cfg.cache_dir.join(&fname);
            let tmp_path = self.cfg.cache_dir.join(format!("{}.tmp", fname));
            match encode_disk_world_gz(&wname, &chunks, &pal_entries){
                Ok(comp) => {
                    if fs::write(&tmp_path, comp).is_ok() && fs::rename(&tmp_path, &full_path).is_ok(){
                        println!("[Supervisor:Rust] Saved {} ({} chunks, SVW2)", fname, chunks.len());
                    }else{
                        ws.dirty.store(true, Ordering::Relaxed);
                    }
                },
                Err(_) => ws.dirty.store(true, Ordering::Relaxed),
            }
        }
    }
}

fn percent_decode(input: &str) -> Option<String>{
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len(){
        if bytes[i] == b'%'{
            if i + 2 >= bytes.len(){ return None; }
            let hi = hex_val(bytes[i + 1])?;
            let lo = hex_val(bytes[i + 2])?;
            out.push((hi << 4) | lo);
            i += 3;
        }else{
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn hex_val(b: u8) -> Option<u8>{
    match b{
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}
