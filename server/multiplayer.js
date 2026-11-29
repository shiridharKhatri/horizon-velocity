import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { cars } from "../src/config/cars.js";
import { regions } from "../src/config/regions.js";
import { maxPlayers, roomCode, snapshotInterval, validPose, version } from "../src/online/protocol.js";

const origins = new Set((process.env.MULTIPLAYER_ORIGINS ??
  "http://localhost:5173,http://127.0.0.1:5173,http://127.0.0.1:4187").split(",").map((s) => s.trim()));
const roomLimit = Math.min(maxPlayers, Math.max(2, Number.parseInt(process.env.MULTIPLAYER_MAX_PLAYERS, 10) || maxPlayers));
const reconnectMs = 60_000;
const inviteMs = 24 * 60 * 60_000;
const rooms = new Map();
const carIds = new Set(cars.map((c) => c.id));
const regionIds = new Set(regions.map((r) => r.id));
const weathers = ["Clear", "Light rain", "Heavy rain"];
const hours = ["Morning", "Afternoon", "Sunset", "Night"];
const server = createServer((req, res) => {
  res.writeHead(req.url === "/health" ? 200 : 404).end();
});
const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

server.on("upgrade", (req, socket, head) => {
  if (req.url !== "/multiplayer" || !origins.has(req.headers.origin) || sockets.clients.size >= 512) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    return;
  }
  sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit("connection", ws));
});

function send(ws, message) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 262144) return ws.terminate();
  ws.send(JSON.stringify(message));
}
function broadcast(room, message) {
  for (const player of room.players.values()) send(player.ws, message);
}
function publish(room) {
  broadcast(room, {
    type: "room", code: room.code, host: room.host, run: room.run, phase: room.phase,
    settings: room.settings, limit: roomLimit,
    players: [...room.players.values()].map(({ id, name, car, paint, finish, ready, ws, slot }) =>
      ({ id, name, car, paint, finish, ready, slot, connected: Boolean(ws) })),
  });
}
function electHost(room) {
  if (!room.players.get(room.host)?.ws)
    room.host = [...room.players.values()].find((p) => p.ws)?.id ?? null;
}
function detach(room, player, permanent) {
  player.ws = null;
  player.ready = false;
  player.last = null;
  player.expires = Date.now() + reconnectMs;
  if (permanent) room.players.delete(player.id);
  if (!room.players.size) rooms.delete(room.code);
  electHost(room);
  publish(room);
}

sockets.on("connection", (ws) => {
  let room, player, greeted = false, alive = true, budget = 60, refill = performance.now();
  const helloTimeout = setTimeout(() => { if (!greeted) ws.close(1008, "Handshake timed out"); }, 5000);
  const error = (message) => send(ws, { type: "error", message });
  const attach = () => {
    player.ws = ws;
    player.seq = -1;
    electHost(room);
    send(ws, { type: "joined", code: room.code, id: player.id, token: player.token });
    publish(room);
  };
  ws.on("error", () => {});
  ws.on("pong", () => { alive = true; });
  const heartbeat = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    ws.ping();
  }, 10_000);
  ws.on("close", () => {
    clearInterval(heartbeat);
    clearTimeout(helloTimeout);
    if (player?.ws === ws) detach(room, player, false);
  });
  ws.on("message", (data, binary) => {
    const now = Date.now();
    const tick = performance.now();
    budget = Math.min(60, budget + (tick - refill) * .035);
    refill = tick;
    if (--budget < 0 || binary) return ws.close(1008, "Message limit exceeded");
    let m;
    try { m = JSON.parse(data.toString()); } catch { return error("Invalid message."); }
    if (!m || typeof m !== "object") return error("Invalid message.");
    if (!greeted) {
      if (m.type !== "hello" || m.version !== version) {
        error("Game versions differ. Reload Horizon Velocity and try again.");
        return ws.close(4001);
      }
      greeted = true;
      return send(ws, { type: "hello" });
    }

    if (["create", "join", "resume"].includes(m.type)) {
      if (player) return error("Leave your current room first.");
      if (m.type !== "create") {
        if (typeof m.code !== "string" || !roomCode.test(m.code)) return error("Enter a valid room code.");
        room = rooms.get(m.code);
        if (!room) return error("This invitation has expired or the room has closed.");
      }
      if (m.type === "resume") {
        player = [...room.players.values()].find((p) => p.token === m.token && (p.ws || p.expires > now));
        if (!player) return error("Your previous session has expired. Join again with an invitation.");
        player.ws?.close(4002, "Session resumed elsewhere");
        player.last = null;
        return attach();
      }
      const name = typeof m.name === "string" ? m.name.trim() : "";
      if (!name || name.length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) return error("Enter a display name of 1–24 characters.");
      if (!carIds.has(m.car)) return error("Choose an available vehicle.");
      if (m.type === "create") {
        if (rooms.size >= 256) return error("The server is at capacity. Try again shortly.");
        let code;
        do { code = randomBytes(6).toString("hex").toUpperCase(); } while (rooms.has(code));
        room = {
          code, expires: now + inviteMs, players: new Map(), phase: "lobby", run: 0,
          settings: { region: regionIds.has(m.region) ? m.region : "alpine", capacity: roomLimit, weather: "Clear", hour: "Afternoon" },
        };
        rooms.set(code, room);
      } else {
        if (now >= room.expires) return error("This invitation has expired.");
        if (room.phase !== "lobby") return error("This session has started. Ask the host to reopen the lobby.");
        if (room.players.size >= room.settings.capacity) return error("This room is full.");
      }
      player = {
        id: randomUUID(), token: randomBytes(32).toString("hex"), name, car: m.car,
        paint: typeof m.paint === "string" && /^#[a-f\d]{6}$/i.test(m.paint) ? m.paint : "#bbc3c5",
        finish: m.finish === "matte" ? "matte" : "gloss", ready: false,
      };
      room.players.set(player.id, player);
      return attach();
    }
    if (player?.ws !== ws) return error("Join a room first.");

    switch (m.type) {
      case "leave":
        detach(room, player, true);
        player = room = null;
        return send(ws, { type: "left" });
      case "pose": {
        if (room.phase !== "driving" || m.run !== room.run || !validPose(m.pose) || m.pose.seq <= player.seq) return;
        player.seq = m.pose.seq;
        const cut = !player.last || m.pose.cut !== player.last.cut ||
          Math.hypot(...m.pose.position.map((x, i) => x - player.last.position[i])) > 45;
        player.generation = (player.generation ?? 0) + Number(cut);
        const { seq, cut: cutId, position, rotation, wheels, lit, braking, wear } = m.pose;
        player.last = { seq, cut: cutId, position, rotation, wheels, lit, braking, wear,
          generation: player.generation, id: player.id, time: tick };
        return;
      }
      case "car":
        if (room.phase !== "lobby" || !carIds.has(m.car)) return;
        player.car = m.car;
        player.ready = false;
        return publish(room);
      case "ready":
        if (room.phase !== "lobby" || typeof m.ready !== "boolean") return;
        player.ready = m.ready;
        return publish(room);
    }
    if (room.host !== player.id) return error("Only the host can do that.");
    switch (m.type) {
      case "settings":
        if (room.phase !== "lobby" || !regionIds.has(m.region) || !weathers.includes(m.weather) ||
          !hours.includes(m.hour) || !Number.isInteger(m.capacity) ||
          m.capacity < Math.max(2, room.players.size) || m.capacity > roomLimit)
          return error("Choose valid session settings and enough slots for everyone.");
        room.settings = { region: m.region, capacity: m.capacity, weather: m.weather, hour: m.hour };
        for (const p of room.players.values()) p.ready = false;
        return publish(room);
      case "start":
        if (room.phase !== "lobby" || room.players.size < 2 || [...room.players.values()].some((p) => !p.ws || !p.ready))
          return error("At least two connected drivers must be ready.");
        room.phase = "driving";
        room.run++;
        [...room.players.values()].forEach((p, slot) => { p.seq = -1; p.last = null; p.slot = slot; });
        return publish(room);
      case "lobby":
        room.phase = "lobby";
        for (const p of room.players.values()) { p.ready = false; p.last = null; }
        return publish(room);
      case "remove": {
        const target = room.players.get(m.id);
        if (!target || target === player) return error("Choose another driver to remove.");
        send(target.ws, { type: "left", message: "The host removed you from the room." });
        detach(room, target, true);
        return;
      }
      default:
        return error("Unknown room action.");
    }
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    let changed = false;
    for (const p of room.players.values()) {
      if (!p.ws && p.expires <= now) { room.players.delete(p.id); changed = true; }
    }
    if (!room.players.size) { rooms.delete(code); continue; }
    if (changed) publish(room);
    if (room.phase !== "driving") continue;
    const states = [...room.players.values()].flatMap((p) =>
      p.ws && p.last && p.last !== p.sent ? [p.sent = p.last] : []);
    if (!states.length) continue;
    const encoded = JSON.stringify({ type: "poses", run: room.run, states });
    for (const p of room.players.values()) {
      if (p.ws?.readyState === WebSocket.OPEN && p.ws.bufferedAmount < 32768) p.ws.send(encoded);
    }
  }
}, snapshotInterval).unref();

server.listen(Number(process.env.PORT ?? 4190), process.env.HOST ?? "127.0.0.1", () => {
  console.log("Horizon Velocity multiplayer listening on", server.address());
});
