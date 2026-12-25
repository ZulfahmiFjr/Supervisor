# Supervisor

Real-time web dashboard, interactive live map, player tracker, server telemetry, and console bridge for PocketMine-MP / Altay servers.

## Features (v2.1.0)

- **Hardened Bridge Server (`server.js`)**:
  - Dual HTTP + WebSocket bridge with `/config.json` and `/health` endpoints.
  - Static path traversal protection and world-name sanitization.
  - Optional role-based token authentication (`ATLAS_SERVER_TOKEN`, `ATLAS_VIEWER_TOKEN`, `ATLAS_ADMIN_TOKEN`) with read-only viewer protection and admin elevation for console commands.
  - True multi-world chunk storage, selective per-viewer world streaming (`world.select`), async atomic gzip autosave with dirty tracking, and ring-buffered console log history replay.
- **High-Performance Live Map Engine**:
  - `ImageData`-backed chunk renderer with rich Minecraft/Bedrock block palette, hillshade relief, elevation contour lines, and water depth tinting.
  - Multi-world client cache isolation, accurate negative-coordinate chunk/block math, cursor-anchored wheel zoom (`0.25x` – `8x`), touch drag + pinch-to-zoom, hover coordinates & block tooltip, player skin face markers (`player.face`), and camera follow tracking.
- **Complete Responsive Dashboard**:
  - **Players**: Live search, world badge, decoded skin avatar, coordinates, teleport/center, and camera follow.
  - **Statistics**: Real-time TPS, memory usage, player/viewer counts, world/cached chunk metrics, renderer FPS, and live 60-sample TPS sparkline.
  - **Settings**: Map overlay toggles, terrain shading controls, coordinate camera jump, and WebSocket connection/token management.
  - **Live Console**: Minecraft `§` formatting color renderer, category filters (`All`, `Server`, `Chat`, `Cmd`), Up/Down command history, and admin-guarded command dispatch.

## Installation & Usage

```bash
git clone https://github.com/ZulfahmiFjr/Supervisor.git
cd Supervisor
npm install
npm run build
npm start
```

Development mode (Vite frontend + Node bridge):

```bash
# Terminal 1: bridge server
npm start

# Terminal 2: Vite dev server (proxies /config.json & /health)
npm run dev
```

Open `http://localhost:8080` (production) or `http://localhost:5173` (development).

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `ATLAS_WEB_PORT` | `8080` | HTTP port serving `dist/`, `/config.json`, and `/health` |
| `ATLAS_WS_PORT` | `27095` | WebSocket port for Minecraft server bridge and browser viewers |
| `ATLAS_BIND_HOST` | `0.0.0.0` | Network interface to bind HTTP and WebSocket servers |
| `ATLAS_HOST` | *(browser host)* | Optional public hostname advertised via `/config.json` |
| `ATLAS_WS_URL` | *(auto)* | Optional full WebSocket URL (e.g. `wss://map.example.com/ws`) |
| `ATLAS_SERVER_TOKEN` | *(disabled)* | Optional shared secret required for `login.server` bridge connections |
| `ATLAS_VIEWER_TOKEN` | *(disabled)* | Optional token required for `login.viewer` dashboard connections |
| `ATLAS_ADMIN_TOKEN` | *(disabled)* | Optional token enabling console command execution (viewers stay read-only when set) |
| `ATLAS_AUTOSAVE_MS` | `300000` | Interval in milliseconds for dirty-world gzip cache autosave (min `5000`) |
| `ATLAS_LOG_HISTORY` | `120` | Number of recent console/chat log entries replayed to new viewers (min `10`) |
| `ATLAS_CACHE_DIR` | `./cache/map` | Directory for persisted `.bin` gzipped world map caches |
