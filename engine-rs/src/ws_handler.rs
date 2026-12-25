use crate::protocol::{decode_binary_frame, parse_legacy_chunk, BinaryPacket, ChunkData};
use crate::state::{AppState, ServerHandle, ViewerHandle, WsOut};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tokio::sync::mpsc::UnboundedSender;

pub struct ConnContext{
    pub id: u64,
    pub tx: UnboundedSender<WsOut>,
    pub is_server: bool,
}

impl ConnContext{

    pub fn send_json(&self, val: &Value){
        let _ = self.tx.send(WsOut::Text(val.to_string()));
    }
}

pub fn on_connect(state: &Arc<AppState>, tx: UnboundedSender<WsOut>) -> ConnContext{
    let id = state.next_conn_id.fetch_add(1, Ordering::Relaxed);
    let ctx = ConnContext{ id, tx, is_server: false };
    ctx.send_json(&json!({ "type": "challenge", "body": { "engine": "rust", "binaryProtocol": "SVB1", "tileEngine": true, "viewerAuthRequired": !state.cfg.viewer_token.is_empty(), "adminAuthRequired": !state.cfg.admin_token.is_empty() } }));
    ctx
}

pub fn on_disconnect(state: &Arc<AppState>, ctx: &ConnContext){
    if ctx.is_server{
        let mut replaced = false;
        if let Ok(mut guard) = state.server_client.write(){
            if guard.as_ref().map(|s| s.id) == Some(ctx.id){
                *guard = None;
                replaced = true;
            }
        }
        if replaced{
            println!("[Supervisor:Rust] Server disconnected");
            state.players.clear();
            state.broadcast_json_to_viewers(&json!({ "type": "server.status", "body": { "connected": false, "name": "" } }), |_| true);
            state.broadcast_json_to_viewers(&json!({ "type": "info", "body": state.build_info_payload() }), |_| true);
        }
    }else if state.viewers.remove(&ctx.id).is_some(){
        state.broadcast_json_to_viewers(&json!({ "type": "info", "body": state.build_info_payload() }), |_| true);
    }
}

pub fn on_binary(state: &Arc<AppState>, ctx: &ConnContext, data: &[u8]){
    if !ctx.is_server{ return; }
    let Some(decoded) = decode_binary_frame(data) else { return; };
    match decoded{
        BinaryPacket::Palette(pal) => { state.ingest_palette(&pal); },
        BinaryPacket::Chunks{ world, palette, chunks } => {
            if !palette.is_empty(){ state.ingest_palette(&palette); }
            if chunks.is_empty(){ return; }
            ingest_chunks_and_notify(state, &world, chunks);
        },
    }
}

pub fn on_text(state: &Arc<AppState>, ctx: &mut ConnContext, text: &str){
    let Ok(packet) = serde_json::from_str::<Value>(text) else { return; };
    let Some(ptype) = packet.get("type").and_then(|v| v.as_str()) else { return; };
    let body = packet.get("body").cloned().unwrap_or(Value::Null);
    if ptype == "login.server"{
        handle_server_login(state, ctx, &body);
        return;
    }
    if ptype == "login.viewer"{
        handle_viewer_login(state, ctx, &body);
        return;
    }
    if ctx.is_server{
        handle_server_packet(state, ptype, &body, &packet);
        return;
    }
    if let Some(meta) = state.viewers.get(&ctx.id).map(|e| e.value().clone()){
        if meta.authed{ handle_viewer_packet(state, ctx, &meta, ptype, &body); }
    }
}

fn ingest_chunks_and_notify(state: &Arc<AppState>, world: &str, chunks: Vec<ChunkData>){
    let (wname, total_chunks, world_rev, dirty_tiles, is_new) = state.upsert_chunks(world, chunks);
    if is_new{
        let worlds = state.world_names();
        let def = worlds.first().cloned().unwrap_or_else(|| "world".to_string());
        state.broadcast_json_to_viewers(&json!({ "type": "worlds", "body": { "worlds": worlds, "defaultWorld": def } }), |_| true);
    }
    if !dirty_tiles.is_empty(){
        let pkt = json!({ "type": "tile.dirty", "body": { "world": wname, "totalChunks": total_chunks, "worldRev": world_rev, "tiles": dirty_tiles } });
        state.broadcast_json_to_viewers(&pkt, |v| v.world == wname);
    }
}

fn sync_world_to_viewer(state: &Arc<AppState>, conn_id: u64, tx: &UnboundedSender<WsOut>, world_name: &str){
    let target = if world_name.trim().is_empty(){ state.world_names().into_iter().next().unwrap_or_else(|| "world".to_string()) }else{ world_name.trim().to_string() };
    if let Some(mut v) = state.viewers.get_mut(&conn_id){ v.world = target.clone(); }
    let (total, tiles, center) = state.worlds.get(&target).map(|w| (w.chunks.len(), w.tile_manifest(), w.center_coords())).unwrap_or((0, Vec::new(), None));
    let pkt = json!({ "type": "world.active", "body": { "world": target, "totalChunks": total, "tileEngine": true, "tiles": tiles, "center": center } });
    let _ = tx.send(WsOut::Text(pkt.to_string()));
}

fn handle_server_login(state: &Arc<AppState>, ctx: &mut ConnContext, body: &Value){
    let token = body.get("token").and_then(|v| v.as_str()).unwrap_or("");
    if !state.cfg.server_token.is_empty() && !AppState::tokens_equal(token, &state.cfg.server_token){
        ctx.send_json(&json!({ "type": "login.server", "body": { "status": false, "message": "Invalid server token" } }));
        let _ = ctx.tx.send(WsOut::Close);
        return;
    }
    state.viewers.remove(&ctx.id);
    ctx.is_server = true;
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("Altay Server").to_string();
    if let Ok(mut guard) = state.server_client.write(){
        if let Some(old) = guard.take(){ let _ = old.tx.send(WsOut::Close); }
        *guard = Some(ServerHandle{ id: ctx.id, name: name.clone(), tx: ctx.tx.clone() });
    }
    state.players.clear();
    println!("[Supervisor:Rust] Server connected: {}", name);
    ctx.send_json(&json!({ "type": "login.server", "body": { "status": true, "message": "Connected to Supervisor", "req_sync": true, "binaryProtocol": "SVB1" } }));
    state.broadcast_json_to_viewers(&json!({ "type": "server.status", "body": { "connected": true, "name": name } }), |_| true);
    state.broadcast_json_to_viewers(&json!({ "type": "info", "body": state.build_info_payload() }), |_| true);
}

fn handle_viewer_login(state: &Arc<AppState>, ctx: &mut ConnContext, body: &Value){
    let token = body.get("token").and_then(|v| v.as_str()).unwrap_or("").trim();
    let is_admin = if state.cfg.admin_token.is_empty(){ true }else{ AppState::tokens_equal(token, &state.cfg.admin_token) };
    let is_allowed = state.cfg.viewer_token.is_empty() || is_admin || AppState::tokens_equal(token, &state.cfg.viewer_token);
    if !is_allowed{
        let reason = if token.is_empty(){ "Authentication token required" }else{ "Invalid access token" };
        ctx.send_json(&json!({ "type": "login.viewer", "body": { "status": false, "reason": reason, "authRequired": true, "viewerAuthRequired": !state.cfg.viewer_token.is_empty(), "adminAuthRequired": !state.cfg.admin_token.is_empty() } }));
        return;
    }
    let worlds = state.world_names();
    let req_world = body.get("world").and_then(|v| v.as_str()).filter(|w| state.worlds.contains_key(*w)).map(|s| s.to_string()).unwrap_or_else(|| worlds.first().cloned().unwrap_or_else(|| "world".to_string()));
    let role = if is_admin{ "admin".to_string() }else{ "viewer".to_string() };
    let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("Viewer").to_string();
    state.viewers.insert(ctx.id, ViewerHandle{ id: ctx.id, tx: ctx.tx.clone(), authed: true, role: role.clone(), world: req_world.clone(), name });
    let (srv_conn, srv_name) = state.server_connected();
    ctx.send_json(&json!({ "type": "login.viewer", "body": { "status": true, "role": role, "engine": "rust", "binaryProtocol": "SVB1", "tileEngine": true, "adminAuthRequired": !state.cfg.admin_token.is_empty(), "viewerAuthRequired": !state.cfg.viewer_token.is_empty(), "serverConnected": srv_conn, "serverName": srv_name, "worlds": worlds, "activeWorld": req_world } }));
    ctx.send_json(&json!({ "type": "info", "body": state.build_info_payload() }));
    if let Ok(hist) = state.log_history.read(){
        if !hist.is_empty(){
            let entries: Vec<Value> = hist.iter().cloned().collect();
            ctx.send_json(&json!({ "type": "log.history", "body": { "entries": entries } }));
        }
    }
    sync_world_to_viewer(state, ctx.id, &ctx.tx, &req_world);
    for p in state.players.iter(){
        let pval = p.value();
        ctx.send_json(&json!({ "type": "player.join", "body": pval }));
        if let Some(face) = pval.get("pixelArray"){
            if !face.is_null(){ ctx.send_json(&json!({ "type": "player.face", "body": { "eid": *p.key(), "pixelArray": face } })); }
        }
    }
    state.broadcast_json_to_viewers(&json!({ "type": "info", "body": state.build_info_payload() }), |_| true);
}

fn handle_server_packet(state: &Arc<AppState>, ptype: &str, body: &Value, raw_packet: &Value){
    match ptype{
        "info" => {
            if let Ok(mut g) = state.last_server_info.write(){ *g = Some(body.clone()); }
            state.broadcast_json_to_viewers(&json!({ "type": "info", "body": state.build_info_payload() }), |_| true);
        },
        "palette" => {
            if let Some(obj) = body.get("palette").and_then(|v| v.as_object()){
                let pairs: Vec<(u16, String)> = obj.iter().filter_map(|(k, v)| Some((k.parse().ok()?, v.as_str()?.to_string()))).collect();
                state.ingest_palette(&pairs);
            }
        },
        "log" => {
            if let Some(msg) = body.get("message").and_then(|v| v.as_str()){
                let lvl = body.get("level").and_then(|v| v.as_str()).unwrap_or("info");
                state.push_log(json!({ "type": "log", "message": msg, "level": lvl, "time": AppState::now_ms() }));
                state.broadcast_json_to_viewers(raw_packet, |_| true);
            }
        },
        "message" => {
            if let Some(msg) = body.get("message").and_then(|v| v.as_str()){
                state.push_log(json!({ "type": "message", "message": msg, "time": AppState::now_ms() }));
                state.broadcast_json_to_viewers(raw_packet, |_| true);
            }
        },
        "player.message" => {
            if let Some(msg) = body.get("message").and_then(|v| v.as_str()){
                let eid = body.get("eid").and_then(|v| v.as_i64()).unwrap_or(0);
                let pname = state.players.get(&eid).and_then(|p| p.get("name").and_then(|n| n.as_str()).map(|s| s.to_string())).or_else(|| body.get("name").and_then(|n| n.as_str()).map(|s| s.to_string())).unwrap_or_else(|| "Unknown".to_string());
                state.push_log(json!({ "type": "player.message", "eid": eid, "name": pname, "message": msg, "time": AppState::now_ms() }));
                state.broadcast_json_to_viewers(raw_packet, |_| true);
            }
        },
        "chunk" => {
            if let Some(cval) = body.get("chunk"){
                if let Some((world, ch, pal)) = parse_legacy_chunk(cval, "world"){
                    if !pal.is_empty(){ state.ingest_palette(&pal); }
                    ingest_chunks_and_notify(state, &world, vec![ch]);
                }
            }
        },
        "sector" => {
            let fallback_world = body.get("world").and_then(|v| v.as_str()).unwrap_or("world");
            if let Some(arr) = body.get("chunks").and_then(|v| v.as_array()){
                let mut grouped: HashMap<String, Vec<ChunkData>> = HashMap::new();
                for cval in arr{
                    if let Some((w, ch, pal)) = parse_legacy_chunk(cval, fallback_world){
                        if !pal.is_empty(){ state.ingest_palette(&pal); }
                        grouped.entry(w).or_default().push(ch);
                    }
                }
                for (w, list) in grouped{ ingest_chunks_and_notify(state, &w, list); }
            }
            if let Some(ents) = body.get("entities"){
                if ents.is_array(){ state.broadcast_json_to_viewers(&json!({ "type": "sector", "body": { "entities": ents } }), |_| true); }
            }
        },
        "player.join" => {
            if let Some(eid) = body.get("eid").and_then(|v| v.as_i64()){
                let name = body.get("name").and_then(|v| v.as_str()).unwrap_or("Unknown");
                state.players.insert(eid, body.clone());
                state.push_log(json!({ "type": "system", "level": "success", "message": format!("Player {} joined the game.", name), "time": AppState::now_ms() }));
                state.broadcast_json_to_viewers(raw_packet, |_| true);
                state.broadcast_json_to_viewers(&json!({ "type": "info", "body": state.build_info_payload() }), |_| true);
            }
        },
        "player.leave" => {
            if let Some(eid) = body.get("eid").and_then(|v| v.as_i64()){
                let old = state.players.remove(&eid).map(|(_, v)| v);
                let name = body.get("name").and_then(|v| v.as_str()).or_else(|| old.as_ref().and_then(|o| o.get("name").and_then(|v| v.as_str()))).unwrap_or("Unknown");
                state.push_log(json!({ "type": "system", "level": "error", "message": format!("Player {} left the game.", name), "time": AppState::now_ms() }));
                state.broadcast_json_to_viewers(raw_packet, |_| true);
                state.broadcast_json_to_viewers(&json!({ "type": "info", "body": state.build_info_payload() }), |_| true);
            }
        },
        "entity.position" => {
            if let Some(eid) = body.get("eid").and_then(|v| v.as_i64()){
                if let Some(mut p) = state.players.get_mut(&eid){
                    if let Some(obj) = p.as_object_mut(){
                        if let Some(pos) = body.get("position"){ obj.insert("position".to_string(), pos.clone()); }
                        if let Some(w) = body.get("world"){ obj.insert("world".to_string(), w.clone()); }
                    }
                }
            }
            state.broadcast_json_to_viewers(raw_packet, |_| true);
        },
        "player.face" => {
            if let Some(eid) = body.get("eid").and_then(|v| v.as_i64()){
                if let Some(mut p) = state.players.get_mut(&eid){
                    if let Some(obj) = p.as_object_mut(){
                        if let Some(pa) = body.get("pixelArray"){ obj.insert("pixelArray".to_string(), pa.clone()); }
                    }
                }
            }
            state.broadcast_json_to_viewers(raw_packet, |_| true);
        },
        _ => state.broadcast_json_to_viewers(raw_packet, |_| true),
    }
}

fn handle_viewer_packet(state: &Arc<AppState>, ctx: &ConnContext, meta: &ViewerHandle, ptype: &str, body: &Value){
    match ptype{
        "auth.elevate" => {
            let token = body.get("token").and_then(|v| v.as_str()).unwrap_or("").trim();
            let ok = state.cfg.admin_token.is_empty() || AppState::tokens_equal(token, &state.cfg.admin_token);
            let mut next_role = meta.role.clone();
            if ok{
                next_role = "admin".to_string();
                if let Some(mut v) = state.viewers.get_mut(&ctx.id){ v.role = next_role.clone(); }
            }
            ctx.send_json(&json!({ "type": "auth.elevate", "body": { "status": ok, "role": next_role, "reason": if ok{ "" }else{ "Invalid admin token" } } }));
        },
        "world.select" => {
            let target = body.get("world").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !target.is_empty() && state.worlds.contains_key(target){ sync_world_to_viewer(state, ctx.id, &ctx.tx, target); }
        },
        "command" => {
            if meta.role != "admin"{
                ctx.send_json(&json!({ "type": "message", "body": { "message": "Read-only viewer: unlock Admin mode to execute commands.", "level": "error" } }));
                return;
            }
            let cmd = body.get("command").and_then(|v| v.as_str()).unwrap_or("").trim();
            if cmd.is_empty() || cmd.len() > 512{ return; }
            let server_tx = state.server_client.read().ok().and_then(|g| g.as_ref().map(|s| s.tx.clone()));
            if let Some(stx) = server_tx{
                println!("[Supervisor:Rust] Cmd ({}) > {}", meta.name, cmd);
                let _ = stx.send(WsOut::Text(json!({ "type": "command", "body": { "command": cmd } }).to_string()));
            }else{
                ctx.send_json(&json!({ "type": "message", "body": { "message": "Minecraft server is not connected.", "level": "error" } }));
            }
        },
        "viewport" => {
            let wx = body.get("worldX").and_then(|v| v.as_f64());
            let wz = body.get("worldZ").and_then(|v| v.as_f64());
            let rad = body.get("radius").and_then(|v| v.as_f64());
            if let (Some(x), Some(z), Some(r)) = (wx, wz, rad){
                if x.is_finite() && z.is_finite() && r.is_finite(){
                    let server_tx = state.server_client.read().ok().and_then(|g| g.as_ref().map(|s| s.tx.clone()));
                    if let Some(stx) = server_tx{
                        let clamped = (r.round() as i32).clamp(1, 32);
                        let pkt = json!({ "type": "viewport", "body": { "world": meta.world, "worldX": x.round() as i32, "worldZ": z.round() as i32, "radius": clamped } });
                        let _ = stx.send(WsOut::Text(pkt.to_string()));
                    }
                }
            }
        },
        _ => {},
    }
}
