mod protocol;
mod state;
mod tile;
mod ws_handler;

use axum::extract::ws::{Message as AxumWsMsg, WebSocketUpgrade};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use state::{AppState, Config, WsOut};
use tile::RenderMode;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::Message as TungMsg;

#[derive(Deserialize)]
struct TileQuery{
    mode: Option<String>,
    rot: Option<u8>,
    h: Option<u8>,
    c: Option<u8>,
    w: Option<u8>,
}

#[derive(Deserialize)]
struct TileManifestQuery{
    world: String,
    mode: Option<String>,
    rot: Option<u8>,
}

#[derive(Deserialize)]
struct BlockQuery{
    world: String,
    mode: Option<String>,
    rot: Option<u8>,
    x: Option<i32>,
    z: Option<i32>,
    ix: Option<f64>,
    iy: Option<f64>,
}

fn mime_for_path(path: &Path) -> &'static str{
    match path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(){
        Some("html") => "text/html; charset=utf-8",
        Some("js") | Some("mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("svg") => "image/svg+xml",
        Some("ico") => "image/x-icon",
        Some("otf") => "font/otf",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("webp") => "image/webp",
        _ => "application/octet-stream",
    }
}

async fn handle_config(State(state): State<Arc<AppState>>) -> Response{
    let payload = json!({ "engine": "rust", "binaryProtocol": "SVB1", "tileEngine": true, "modes": ["2d", "25d", "iso"], "host": state.cfg.public_host, "bindHost": state.cfg.bind_host, "wsPort": state.cfg.ws_port, "webPort": state.cfg.web_port, "wsUrl": state.cfg.public_ws_url, "viewerAuthRequired": !state.cfg.viewer_token.is_empty(), "adminAuthRequired": !state.cfg.admin_token.is_empty() });
    ([(header::CONTENT_TYPE, "application/json; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], payload.to_string()).into_response()
}

async fn handle_health(State(state): State<Arc<AppState>>) -> Response{
    let (connected, _) = state.server_connected();
    let payload = json!({ "status": "ok", "engine": "rust", "binaryProtocol": "SVB1", "tileEngine": true, "modes": ["2d", "25d", "iso"], "serverConnected": connected, "viewers": state.viewers.len(), "worlds": state.worlds.len(), "chunks": state.total_chunks() });
    ([(header::CONTENT_TYPE, "application/json; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], payload.to_string()).into_response()
}

async fn handle_tile_manifest(State(state): State<Arc<AppState>>, Query(q): Query<TileManifestQuery>) -> Response{
    let mode = RenderMode::from_str(q.mode.as_deref().unwrap_or("2d"));
    let rot = q.rot.unwrap_or(0) & 3;
    let st = state.clone();
    let wname = q.world.trim().to_string();
    let (total, wrev, tiles, center) = tokio::task::spawn_blocking(move || st.tile_manifest_for(&wname, mode, rot)).await.unwrap_or((0, 0, Vec::new(), None));
    let payload = json!({ "world": q.world.trim(), "mode": mode.as_str(), "rot": rot, "totalChunks": total, "worldRev": wrev, "tiles": tiles, "center": center });
    ([(header::CONTENT_TYPE, "application/json; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], payload.to_string()).into_response()
}

async fn handle_block(State(state): State<Arc<AppState>>, Query(q): Query<BlockQuery>) -> Response{
    let mode = RenderMode::from_str(q.mode.as_deref().unwrap_or("2d"));
    let payload = if mode == RenderMode::Iso3D{
        if let (Some(ix), Some(iy)) = (q.ix, q.iy){ state.lookup_iso_block(q.world.trim(), ix, iy, q.rot.unwrap_or(0) & 3).unwrap_or_else(|| json!({ "found": false })) }
        else{ json!({ "found": false }) }
    }else if let (Some(x), Some(z)) = (q.x, q.z){
        state.lookup_block(q.world.trim(), x, z).unwrap_or_else(|| json!({ "found": false }))
    }else{
        json!({ "found": false })
    };
    ([(header::CONTENT_TYPE, "application/json; charset=utf-8"), (header::CACHE_CONTROL, "no-store")], payload.to_string()).into_response()
}

async fn handle_tile(State(state): State<Arc<AppState>>, AxumPath((world, tx, tz_png)): AxumPath<(String, i32, String)>, Query(q): Query<TileQuery>) -> Response{
    let Some(tz_str) = tz_png.strip_suffix(".png") else { return (StatusCode::BAD_REQUEST, "invalid tile path").into_response(); };
    let Ok(tz) = tz_str.parse::<i32>() else { return (StatusCode::BAD_REQUEST, "invalid tile coord").into_response(); };
    let mode = RenderMode::from_str(q.mode.as_deref().unwrap_or("2d"));
    let rot = q.rot.unwrap_or(0) & 3;
    let hillshade = q.h.unwrap_or(1) != 0;
    let contours = q.c.unwrap_or(1) != 0;
    let water = q.w.unwrap_or(1) != 0;
    let st = state.clone();
    let rendered = tokio::task::spawn_blocking(move || st.render_or_get_tile(&world, tx, tz, mode, rot, hillshade, contours, water)).await.ok().flatten();
    match rendered{
        Some(bytes) => ([(header::CONTENT_TYPE, "image/png"), (header::CACHE_CONTROL, "public, max-age=15")], bytes).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    }
}

async fn handle_axum_ws(State(state): State<Arc<AppState>>, ws: WebSocketUpgrade) -> Response{
    ws.max_message_size(8 * 1024 * 1024).on_upgrade(move |socket| async move{
        let (mut sink, mut stream) = socket.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<WsOut>();
        let mut ctx = ws_handler::on_connect(&state, tx);
        let send_task = tokio::spawn(async move{
            while let Some(msg) = rx.recv().await{
                let res = match msg{
                    WsOut::Text(s) => sink.send(AxumWsMsg::Text(s.into())).await,
                    WsOut::Binary(b) => sink.send(AxumWsMsg::Binary(b.into())).await,
                    WsOut::Close => { let _ = sink.send(AxumWsMsg::Close(None)).await; break; },
                };
                if res.is_err(){ break; }
            }
        });
        while let Some(Ok(msg)) = stream.next().await{
            match msg{
                AxumWsMsg::Text(t) => ws_handler::on_text(&state, &mut ctx, t.as_str()),
                AxumWsMsg::Binary(b) => ws_handler::on_binary(&state, &ctx, b.as_ref()),
                AxumWsMsg::Close(_) => break,
                _ => {},
            }
        }
        send_task.abort();
        ws_handler::on_disconnect(&state, &ctx);
    })
}

async fn handle_static(State(state): State<Arc<AppState>>, uri: Uri) -> Response{
    let Some(file_path) = state.resolve_static_path(uri.path()) else {
        return (StatusCode::FORBIDDEN, "403 Forbidden").into_response();
    };
    match tokio::fs::read(&file_path).await{
        Ok(content) => ([(header::CONTENT_TYPE, mime_for_path(&file_path))], content).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "404 Not Found (Run \"npm run build\" first)").into_response(),
    }
}

async fn run_ws_listener(state: Arc<AppState>, listener: TcpListener){
    let mut ws_cfg = WebSocketConfig::default();
    ws_cfg.max_message_size = Some(8 * 1024 * 1024);
    ws_cfg.max_frame_size = Some(8 * 1024 * 1024);
    loop{
        let Ok((stream, _)) = listener.accept().await else { continue; };
        let st = state.clone();
        tokio::spawn(async move{
            let Ok(ws_stream) = tokio_tungstenite::accept_async_with_config(stream, Some(ws_cfg)).await else { return; };
            let (mut sink, mut stream) = ws_stream.split();
            let (tx, mut rx) = mpsc::unbounded_channel::<WsOut>();
            let mut ctx = ws_handler::on_connect(&st, tx);
            let send_task = tokio::spawn(async move{
                while let Some(msg) = rx.recv().await{
                    let res = match msg{
                        WsOut::Text(s) => sink.send(TungMsg::Text(s.into())).await,
                        WsOut::Binary(b) => sink.send(TungMsg::Binary(b.into())).await,
                        WsOut::Close => { let _ = sink.send(TungMsg::Close(None)).await; break; },
                    };
                    if res.is_err(){ break; }
                }
            });
            while let Some(Ok(msg)) = stream.next().await{
                match msg{
                    TungMsg::Text(t) => ws_handler::on_text(&st, &mut ctx, t.as_str()),
                    TungMsg::Binary(b) => ws_handler::on_binary(&st, &ctx, b.as_ref()),
                    TungMsg::Close(_) => break,
                    _ => {},
                }
            }
            send_task.abort();
            ws_handler::on_disconnect(&st, &ctx);
        });
    }
}

async fn shutdown_signal(){
    let ctrl_c = async { let _ = tokio::signal::ctrl_c().await; };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()){ sig.recv().await; }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}

#[tokio::main]
async fn main(){
    let cfg = Config::from_env();
    let web_addr = format!("{}:{}", cfg.bind_host, cfg.web_port);
    let ws_addr = format!("{}:{}", cfg.bind_host, cfg.ws_port);
    let display_host = cfg.public_host.clone().unwrap_or_else(|| "127.0.0.1".to_string());
    let autosave_ms = cfg.autosave_ms;
    let state = Arc::new(AppState::new(cfg));
    state.load_cache();
    let app = Router::new().route("/config.json", get(handle_config)).route("/health", get(handle_health)).route("/api/tiles", get(handle_tile_manifest)).route("/api/block", get(handle_block)).route("/tiles/{world}/{tx}/{tz_png}", get(handle_tile)).route("/ws", get(handle_axum_ws)).fallback(get(handle_static)).with_state(state.clone());
    let http_listener = TcpListener::bind(&web_addr).await.expect("gagal bind HTTP port");
    let ws_listener = TcpListener::bind(&ws_addr).await.expect("gagal bind WS port");
    println!("[Supervisor:Rust] Web: http://{}:{}", display_host, state.cfg.web_port);
    println!("[Supervisor:Rust] Tiles: http://{}:{}/tiles/{{world}}/{{tx}}/{{tz}}.png", display_host, state.cfg.web_port);
    println!("[Supervisor:Rust] WS: ws://{}:{} (SVB1, serverAuth={}, adminAuth={}, viewerAuth={})", display_host, state.cfg.ws_port, !state.cfg.server_token.is_empty(), !state.cfg.admin_token.is_empty(), !state.cfg.viewer_token.is_empty());
    let ws_state = state.clone();
    let ws_task = tokio::spawn(async move{ run_ws_listener(ws_state, ws_listener).await; });
    let save_state = state.clone();
    let save_task = tokio::spawn(async move{
        let mut interval = tokio::time::interval(Duration::from_millis(autosave_ms));
        interval.tick().await;
        loop{
            interval.tick().await;
            let st = save_state.clone();
            let _ = tokio::task::spawn_blocking(move || st.save_dirty_worlds()).await;
        }
    });
    let _ = axum::serve(http_listener, app).with_graceful_shutdown(shutdown_signal()).await;
    println!("\n[Supervisor:Rust] Stopping...");
    ws_task.abort();
    save_task.abort();
    state.save_dirty_worlds();
}
