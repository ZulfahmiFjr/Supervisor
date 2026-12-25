# Supervisor v3.2.0

Real-time web dashboard, Retina 512px semi-3D server-side tile map renderer (`2D` | `2.5D Relief` | `Iso 3D` + 4-way rotation), binary chunk streaming (`SVB1`), full-world incremental disk sync, player tracker, server telemetry, and console bridge for PocketMine-MP / Altay 5 servers.

## Architecture (v3.2.0)

1. **Frontend Dashboard (`Vite 8` + `Tailwind CSS v4` + `@tailwindcss/vite`)**
   - Multi-mode map camera toolbar (`2D` | `2.5D` | `Iso 3D` + `↻ N/E/S/W` rotation, shortcuts `1`/`2`/`3`/`R`):
     - **2D (`mode=2d`)**: Crisp top-down tiles with seamless cross-chunk hillshade, elevation contours, and water depth tinting.
     - **2.5D Relief (`mode=25d`, default)**: 2× supersampled (`512×512`) oblique relief with shaded south-facing cliff extrusions, ray-marched NW cast shadows, and ambient occlusion.
     - **Iso 3D (`mode=iso`)**: True 2:1 diamond 3-face isometric Minecraft diorama with 4-way camera rotation (`N/E/S/W`), 3D elevation player markers, diamond chunk grid, and 3D cursor ray-picking (`/api/block?mode=iso`).
     - **Binary 2D Mode (`SVB1-2D`)**: Automatic fallback for Node.js `server.js` decoding zlib-compressed `SVB1` frames into typed arrays (`Uint16Array` / `Int16Array` / `Uint8Array`).
   - Complete responsive UI tabs: **Players** (search, decoded 8×8 skin avatar, world badge, center/follow/kick), **Statistics** (live TPS sparkline, RAM, viewers, chunks, FPS), **Settings** (map overlays, shading, camera jump, token/WS config), and **Live Console** (`§` Minecraft colors, category filters, Up/Down history, Admin RBAC guard).
2. **Rust Backend Engine (`engine-rs/` — Recommended Production Engine)**
   - Single standalone native binary (`supervisor-server`, ~1.8 MB) built with Axum + Tokio + `tokio-tungstenite` + `flate2` + `png` + `dashmap`.
   - Compact in-memory chunk storage (`1,288` bytes per chunk) + atomic gzipped `SVW2` disk persistence (backward-compatible with legacy JSON `.bin` caches).
   - Serves static `dist/`, `/config.json`, `/health`, `/api/tiles`, `/api/block` (2D & Iso 3D ray-pick), `/tiles/{world}/{tx}/{tz}.png` (`2d`/`25d`/`iso` + `rot=0..3` + shading flags), same-port `/ws`, and dedicated WebSocket listener on `ATLAS_WS_PORT`.
   - Constant-time token RBAC (`ATLAS_SERVER_TOKEN`, `ATLAS_VIEWER_TOKEN`, `ATLAS_ADMIN_TOKEN`), static path-traversal protection (`403`), and world filename sanitization.
3. **Node.js Reference Engine (`server.js` + `ws 8.23.4` + `protocol/binary.js`)**
   - Full `SVB1` binary WebSocket + `SVW2` disk persistence parity with the Rust engine for local development or environments without Rust builds.
4. **Altay Plugin Bridge (`plugin/SupervisorBridge/` — PHP 8.2 + Rust FFI)**
   - Modular Altay 5 plugin (`ZulfahmiFjr\SupervisorBridge\Main`) with non-blocking RFC-6455 `ws://`/`wss://` client, `ThreadSafeLoggerAttachment` console forwarding, throttled chunk scanner (`max-chunks-per-tick`), live player/skin/TPS sync, and remote admin command execution.
   - Native Rust FFI library (`plugin/SupervisorBridge/native/libsupervisor_ffi.so`) accelerating `SVB1` binary chunk packing, 64×64 & 128×128 skin face extraction (with hat overlay), and WebSocket frame XOR masking — with automatic pure-PHP fallback if FFI is unavailable.

## Quick Start

### 1. Build Frontend (`Vite 8` + `Tailwind v4`)

```bash
npm install
npm run build
```

### 2. Run Rust Backend Engine (Recommended)

```bash
cd engine-rs
cargo build --release
cd ..
./engine-rs/target/release/supervisor-server
```

Or run the Node.js engine:

```bash
npm start
```

### 3. Build & Install Altay Plugin Bridge (`SupervisorBridge`)

```bash
# Build native Rust FFI library
bash plugin/SupervisorBridge/native/build.sh /tmp/supervisor-ffi-out

# Package plugin PHAR (using Altay PHP 8.2+)
php -d phar.readonly=0 plugin/SupervisorBridge/build-phar.php /tmp/supervisor-ffi-out/SupervisorBridge.phar
```

Install on Altay server:
- Copy `SupervisorBridge.phar` → `altay/plugins/SupervisorBridge.phar`
- Copy `libsupervisor_ffi.so` & `plugin/SupervisorBridge/native/supervisor_ffi.h` → `altay/native/`
- Configure `altay/plugin_data/SupervisorBridge/config.yml` (`host`, `port`, `token`, `server-name`)
- In-game / console commands: `/supervisor status`, `/supervisor sync`, `/supervisor reconnect`, `/supervisor reload` (alias `/sv`)

## Environment Variables (Rust & Node Backends)

| Variable | Default | Description |
| --- | --- | --- |
| `ATLAS_WEB_PORT` | `8080` | HTTP port serving `dist/`, `/config.json`, `/health`, `/tiles`, `/api/block`, `/ws` |
| `ATLAS_WS_PORT` | `27095` | Dedicated WebSocket port for Altay bridge and dashboard viewers |
| `ATLAS_BIND_HOST` | `0.0.0.0` | Network interface for HTTP and WebSocket listeners |
| `ATLAS_HOST` | *(browser host)* | Optional public hostname advertised via `/config.json` |
| `ATLAS_WS_URL` | *(auto)* | Optional full WebSocket URL (e.g. `wss://map.example.com/ws`) |
| `ATLAS_SERVER_TOKEN` | *(disabled)* | Optional shared secret required for `login.server` bridge auth |
| `ATLAS_VIEWER_TOKEN` | *(disabled)* | Optional token required for `login.viewer` dashboard auth |
| `ATLAS_ADMIN_TOKEN` | *(disabled)* | Optional token enabling Admin console commands (viewers stay read-only when set) |
| `ATLAS_AUTOSAVE_MS` | `300000` | Dirty-world `SVW2` gzip cache autosave interval in ms (min `5000`) |
| `ATLAS_LOG_HISTORY` | `120` | Console/chat log ring buffer replayed on viewer connect (min `10`) |
| `ATLAS_CACHE_DIR` | `./cache/map` | Directory for persisted `.bin` gzipped `SVW2` world caches |
| `ATLAS_DIST_DIR` | `./dist` | Static frontend bundle directory (Rust engine) |
