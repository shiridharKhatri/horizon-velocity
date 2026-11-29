# Private multiplayer

## Local development

Use the project's Node 22 environment. Run `npm ci`, then start `npm run multiplayer` and `npm run dev` in separate terminals. Open the Vite address, choose **Online**, enter a driver alias and create a room. Open its invitation in a second browser profile or private window, select a vehicle and join. Both drivers must ready up before the host can launch Free Roam. The lobby's local invitation works on the same computer.

Playwright starts both loopback servers. Run `npm run test:browser -- --project=chromium tests/multiplayer.spec.js`. See [PROGRESS.md](../PROGRESS.md) for the cached Chromium override used on this Mac.

## Frontend hosting

Build with `VITE_MULTIPLAYER_URL=wss://realtime.example.com/multiplayer npm run build`. Publish `dist/` to a static HTTPS host. Configure a history fallback so direct visits to `/join/<ROOM_CODE>` serve `index.html` and asset requests serve their original files. The game generates links from the browser's origin. Use the public HTTPS game origin when sharing links with remote players. Only the WebSocket endpoint is compiled into the frontend.

## Backend hosting

Deploy one Node process that supports long-lived WebSocket upgrades. Install production dependencies with `npm ci --omit=dev` and run `npm run multiplayer`. Forward `/multiplayer` through the TLS-terminating proxy and use `/health` for the HTTP health check. Configure the proxy to preserve the browser's Origin header and allow long-lived connections.

| Variable | Configuration |
|---|---|
| `HOST` | Defaults to `127.0.0.1`. Use the platform's internal bind address if the proxy runs outside the container. |
| `PORT` | Defaults to `4190`. Use the platform-assigned port where applicable. |
| `MULTIPLAYER_ORIGINS` | Comma-separated exact frontend origins, such as `https://play.example.com`. Set explicitly in production. |
| `MULTIPLAYER_MAX_PLAYERS` | Upper limit from 2 to 8. The host can choose a lower room capacity. |

Keep this service on one instance until it has shared room state or room-aware routing. A restart closes all rooms. Before distributing links, verify the public frontend and its WSS connection with two external clients. This milestone was tested on loopback.

## Authority and lifecycle

The server owns membership, vehicle selections, readiness, host permissions, settings and phase transitions. The first connected driver after a host disconnect becomes host. A disconnected driver has 60 seconds after the server detects the disconnect to reclaim their slot with a per-tab resume token. A reload resumes the session and respawns the driver. Invitations expire after 24 hours and accept new drivers while the lobby is open. Anyone holding the code can join an open lobby. If the host removes a player, their resume token stops working. They can still join afresh with a valid code while the lobby is open.

Each browser runs its own Rapier vehicle and sends snapshots up to 20 times per second. The server bounds payload sizes and validated pose fields, rate limits sockets, drops stale sequence numbers and relays snapshots to room members. The renderer buffers updates, interpolates position, orientation and wheel travel, and resets the buffer on recovery or reconnect. Cars outside the draw range are culled. Stale cars freeze briefly and then disappear. Remote cars are presentation-only and have no local collision bodies. Vehicle paint, finish, lamps, brake lights and an aggregate wear value travel over the wire. Localized deformation, cracked glass, shared props and vehicle audio remain local.

Transport validation constrains updates. Vehicle movement is client-authoritative, so position snapshots alone cannot prove race results. Competitive race authority, gates, timing, standings and rematches belong to Milestone 2. Hosting and eight-player performance verification remain future work.
