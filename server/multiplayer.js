import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { cars } from "../src/config/cars.js";
import { regions } from "../src/config/regions.js";
import { countdownMs, maxPlayers, roomCode, snapshotInterval, validPose, version } from "../src/online/protocol.js";
import * as THREE from "three";
import { circuits, circuitRoute } from "../src/config/circuits.js";
import { advance, buildGates, createRaceState, order } from "../src/gameplay/raceTrack.js";
import { DURATION, ITEMS, RESPAWN_MS, pickupSpots, rollPickup, touches } from "../src/gameplay/powerups.js";

// Race circuits (the same centreline the game builds) and their gates, by region id.
// Map-based circuits (Pokhara) read their route from the region manifest the game also loads.
const publicDir = fileURLToPath(new URL("../public", import.meta.url));
function routeOf(c) {
  if (c.knots) return circuitRoute(c, THREE).route;
  const manifest = JSON.parse(readFileSync(join(publicDir, c.manifest), "utf8"));
  if (!manifest.circuit?.route?.length) throw new Error(`${c.name}: no circuit in ${c.manifest} (run npm run build:region)`);
  return manifest.circuit.route;
}
const racing = Object.fromEntries(Object.entries(circuits).map(([id, c]) => {
  const course = buildGates(routeOf(c), c.gates, c.halfWidth);
  return [id, { circuit: c, ...course, pickups: pickupSpots(course.track, c.pickupLanes) }];
}));
// The grid shows a short intro (at least introMs) before the 3-2-1 countdown.
const loadWaitMs = 25_000, introMs = 3_000, goCountdownMs = 3_000, finishGraceMs = 30_000;
// Test/ops override for the lap count (e.g. 1 for automated races).
const lapsOverride = Number.parseInt(process.env.MULTIPLAYER_RACE_LAPS, 10) || null;

// Horizon Velocity multiplayer server.
// - Quick Race matchmaking: a player is placed in the fullest open public lobby, and a new one
//   is created when all are full or racing. Any number of lobbies run side by side.
// - Private lobbies: invite links/codes, host-controlled settings, start and removal.
// - Lobbies hold up to `maxPlayers` (5) humans; a race needs at least 2. There are never AI
//   drivers. Public lobbies start on their own after a short countdown once everyone present
//   is ready; private ones when the host starts the countdown.
// - No personal data: a display name (or a generated "Driver ####") and random session ids.
// Environment: PORT, HOST, MULTIPLAYER_ORIGINS (comma-separated allowed page origins),
// MULTIPLAYER_MAX_PLAYERS (2–5), MULTIPLAYER_RACE_LAPS (override, for tests).

const origins = new Set((process.env.MULTIPLAYER_ORIGINS ??
  "http://localhost:5173,http://127.0.0.1:5173,http://127.0.0.1:4187").split(",").map((s) => s.trim()).filter(Boolean));
const roomLimit = Math.min(maxPlayers, Math.max(2, Number.parseInt(process.env.MULTIPLAYER_MAX_PLAYERS, 10) || maxPlayers));
const reconnectMs = 60_000;
const inviteMs = 24 * 60 * 60_000;
const rooms = new Map();
const carIds = new Set(cars.map((c) => c.id));
const regionIds = regions.map((r) => r.id);
const weathers = ["Clear", "Light rain", "Heavy rain"];
const hours = ["Morning", "Afternoon", "Sunset", "Night"];
const server = createServer((req, res) => {
  if (req.url === "/health") return res.writeHead(200, { "content-type": "text/plain" }).end("ok");
  // Aggregate counts only (no player data), for monitoring a deployment.
  if (req.url === "/status") {
    const all = [...rooms.values()];
    return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      lobbies: all.length, public: all.filter((r) => r.public).length,
      players: all.reduce((n, r) => n + [...r.players.values()].filter((p) => p.ws).length, 0),
    }));
  }
  res.writeHead(404).end();
});
const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });

server.on("upgrade", (req, socket, head) => {
  if (req.url !== "/multiplayer" || !origins.has(req.headers.origin) || sockets.clients.size >= 1024) {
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
const connected = (room) => [...room.players.values()].filter((p) => p.ws);
function publish(room) {
  broadcast(room, {
    type: "room", code: room.code, host: room.host, run: room.run, phase: room.phase,
    public: room.public, settings: room.settings, limit: roomLimit,
    // Milliseconds left in the start countdown (relative, so client clocks do not matter).
    countdown: room.startsAt ? Math.max(0, room.startsAt - Date.now()) : null,
    votes: tally(room),
    players: [...room.players.values()].map(({ id, name, car, paint, finish, ready, ws, slot, vote }) =>
      ({ id, name, car, paint, finish, ready, slot, vote: vote ?? null, connected: Boolean(ws) })),
  });
}
function tally(room) {
  const votes = Object.fromEntries(regionIds.map((id) => [id, 0]));
  for (const p of room.players.values()) if (p.ws && p.vote) votes[p.vote]++;
  return votes;
}
function electHost(room) {
  if (room.public) { room.host = null; return; }
  if (!room.players.get(room.host)?.ws)
    room.host = [...room.players.values()].find((p) => p.ws)?.id ?? null;
}

// --- start countdown ------------------------------------------------------------------------
function cancelCountdown(room) {
  if (!room.startsAt) return false;
  clearTimeout(room.timer);
  room.startsAt = room.timer = null;
  return true;
}
function beginCountdown(room) {
  cancelCountdown(room);
  room.startsAt = Date.now() + countdownMs(room.public);
  room.timer = setTimeout(() => startRace(room), countdownMs(room.public));
}
function canStart(room) {
  const present = connected(room);
  return room.phase === "lobby" && present.length >= 2 && present.every((p) => p.ready);
}
function startRace(room) {
  room.startsAt = room.timer = null;
  if (!canStart(room) || !rooms.has(room.code)) return publish(room);
  if (room.public) {
    // The most-voted track; ties are broken at random among the leaders.
    const votes = tally(room), best = Math.max(...Object.values(votes));
    const leaders = best ? regionIds.filter((id) => votes[id] === best) : regionIds;
    room.settings.region = leaders[randomInt(leaders.length)];
  }
  launch(room);
}
/** Put everyone present on the grid for a new run (a race when the track has a circuit). */
function launch(room) {
  room.phase = "driving";
  room.run++;
  // Drivers who are not connected stay in the room (they may reconnect) but get no grid slot.
  const present = connected(room);
  present.forEach((p, slot) => { p.seq = -1; p.last = null; p.slot = slot; p.loaded = false; p.rematch = false; p.item = null; });
  const track = racing[room.settings.region];
  room.race = track ? {
    track, phase: "grid", goAt: null, closeAt: null, results: null, createdAt: Date.now(),
    state: createRaceState({ gates: track.gates, laps: lapsOverride ?? track.circuit.laps, ids: present.map((p) => p.id) }),
    loadDeadline: Date.now() + loadWaitMs, sent: 0,
    powerUps: room.settings.powerUps !== false,
    pickups: room.settings.powerUps !== false ? track.pickups.map((p) => ({ id: p.id, available: true, respawnAt: 0 })) : [],
    coins: Object.fromEntries(present.map((p) => [p.id, 0])),
  } : null;
  publish(room);
  publishRace(room);
}

// --- races ----------------------------------------------------------------------------------
function raceView(room) {
  const race = room.race;
  if (!race) return null;
  const now = Date.now(), g = race.track.gates.length;
  const standings = order(race.state).map((r, index) => ({
    id: r.id, position: index + 1, lap: r.lap, next: r.next, finish: r.finish,
    best: r.lapTimes.length ? Math.min(...r.lapTimes) : null, progress: (r.lap * g + r.next) / (race.state.laps * g),
  }));
  return {
    run: room.run, track: race.track.circuit.id, name: race.track.circuit.name, laps: race.state.laps, gates: g,
    phase: race.phase,
    goIn: race.goAt ? race.goAt - now : null, // relative, so client clocks do not matter
    closeIn: race.closeAt ? Math.max(0, race.closeAt - now) : null,
    clock: race.goAt && race.phase !== "grid" ? Math.max(0, (race.phase === "results" ? race.endedAt : now) - race.goAt) / 1000 : 0,
    standings: standings.map((r) => ({ ...r, coins: race.coins[r.id] ?? 0 })), results: race.results,
    powerUps: race.powerUps, pickups: race.pickups.map((p) => p.available),
    rematch: connected(room).filter((p) => p.rematch).map((p) => p.id),
  };
}
function publishRace(room) {
  const view = raceView(room);
  if (!view) return;
  room.race.sent = Date.now();
  broadcast(room, { type: "race", ...view });
}
/** Grid -> GO once everyone has loaded the track (or after a wait), then running -> results. */
function tickRace(room, now) {
  const race = room.race;
  if (!race || room.phase !== "driving") return;
  if (race.phase === "grid" && !race.goAt) {
    const present = connected(room);
    if (present.every((p) => p.loaded) || now >= race.loadDeadline) {
      race.goAt = Math.max(now, race.createdAt + introMs) + goCountdownMs;
      publishRace(room);
    }
  }
  if (race.phase === "grid" && race.goAt && now >= race.goAt) { race.phase = "running"; publishRace(room); }
  if (race.phase === "running") {
    let respawned = false;
    for (const box of race.pickups) if (!box.available && now >= box.respawnAt) { box.available = true; respawned = true; }
    if (respawned) publishRace(room);
    const present = connected(room).filter((p) => race.state.racers[p.id]);
    const allDone = present.length > 0 && present.every((p) => race.state.racers[p.id].finish !== null);
    if (allDone || (race.closeAt && now >= race.closeAt)) finishRace(room, now);
  }
  if (now - race.sent >= 250) publishRace(room);
}
function finishRace(room, now) {
  const race = room.race;
  race.phase = "results";
  race.endedAt = now;
  race.results = order(race.state).map((r, index) => {
    const p = room.players.get(r.id);
    return { id: r.id, name: p?.name ?? "Driver", car: p?.car, position: r.finish !== null ? index + 1 : null,
      time: r.finish, best: r.lapTimes.length ? Math.min(...r.lapTimes) : null, laps: r.lap, coins: race.coins[r.id] ?? 0 };
  });
  publishRace(room);
}
// Public lobbies run themselves: start when everyone present is ready, cancel otherwise;
// a race with fewer than two drivers left returns to the lobby.
function review(room) {
  if (!room.public) {
    if (room.startsAt && !canStart(room)) cancelCountdown(room);
  } else if (room.phase === "lobby") {
    if (canStart(room)) { if (!room.startsAt) beginCountdown(room); }
    else cancelCountdown(room);
  } else if (connected(room).length < 2) {
    toLobby(room);
  }
}
function toLobby(room) {
  cancelCountdown(room);
  room.race = null;
  room.phase = "lobby";
  for (const p of room.players.values()) { p.ready = false; p.last = null; }
}

function detach(room, player, permanent) {
  player.ws = null;
  player.ready = false;
  player.last = null;
  player.expires = Date.now() + reconnectMs;
  if (permanent) room.players.delete(player.id);
  for (const p of room.players.values()) p.reportedBy?.delete(player.id);
  if (!room.players.size) { cancelCountdown(room); rooms.delete(room.code); return; }
  electHost(room);
  review(room);
  publish(room);
}
function newRoom(isPublic, region) {
  let code;
  do { code = randomBytes(6).toString("hex").toUpperCase(); } while (rooms.has(code));
  const room = {
    code, public: isPublic, expires: Date.now() + inviteMs, players: new Map(), phase: "lobby", run: 0,
    host: null, startsAt: null, timer: null,
    settings: { region: regionIds.includes(region) ? region : "alpine", capacity: roomLimit, weather: "Clear", hour: "Afternoon", powerUps: true },
  };
  rooms.set(code, room);
  return room;
}
// Quick Race: the fullest public lobby that is still open, so lobbies fill up instead of
// spreading players thinly; a new one when there is none.
function matchmake() {
  let best = null;
  for (const room of rooms.values()) {
    if (!room.public || room.phase !== "lobby" || room.players.size >= room.settings.capacity) continue;
    if (!best || room.players.size > best.players.size) best = room;
  }
  return best ?? newRoom(true);
}
function displayName(raw) {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return "Driver " + String(randomInt(1000, 10000));
  if (name.length > 24 || /[\p{Cc}\p{Cf}]/u.test(name)) return null;
  return name;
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
    review(room);
    publish(room);
    const view = raceView(room);
    if (view) send(ws, { type: "race", ...view });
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

    if (["create", "join", "resume", "quick"].includes(m.type)) {
      if (player) return error("Leave your current lobby first.");
      if (m.type === "join" || m.type === "resume") {
        if (typeof m.code !== "string" || !roomCode.test(m.code)) return error("Enter a valid room code.");
        room = rooms.get(m.code);
        if (!room) return error("This invitation has expired or the lobby has closed.");
      }
      if (m.type === "resume") {
        player = [...room.players.values()].find((p) => p.token === m.token && (p.ws || p.expires > now));
        if (!player) return error("Your previous session has expired. Join again with an invitation.");
        player.ws?.close(4002, "Session resumed elsewhere");
        player.last = null;
        return attach();
      }
      const name = displayName(m.name);
      if (!name) return error("Display names are up to 24 characters.");
      if (!carIds.has(m.car)) return error("Choose an available vehicle.");
      if (m.type === "create" || m.type === "quick") {
        if (rooms.size >= 512) return error("The server is at capacity. Try again shortly.");
        room = m.type === "quick" ? matchmake() : newRoom(false, m.region);
      } else {
        if (now >= room.expires) return error("This invitation has expired.");
        if (room.phase !== "lobby") return error("This race has already started. Try again when it returns to the lobby.");
        if (room.players.size >= room.settings.capacity) return error("This lobby is full.");
      }
      player = {
        id: randomUUID(), token: randomBytes(32).toString("hex"), name, car: m.car,
        paint: typeof m.paint === "string" && /^#[a-f\d]{6}$/i.test(m.paint) ? m.paint : "#bbc3c5",
        finish: m.finish === "matte" ? "matte" : "gloss", ready: false, vote: null, reportedBy: new Set(),
      };
      room.players.set(player.id, player);
      if (!room.public && !room.host) room.host = player.id;
      return attach();
    }
    if (player?.ws !== ws) return error("Join a lobby first.");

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
        // The server referees the race from the positions it receives.
        const race = room.race;
        if (race?.phase === "running") {
          // Pickups: the server alone decides who drove through a box, so it is never shared.
          const prev = race.state.racers[player.id]?.last;
          if (race.powerUps && prev && prev.cut === cutId && race.state.racers[player.id].finish === null) {
            const here = { x: position[0], z: position[2] };
            for (const box of race.pickups) {
              if (!box.available || !touches(race.track.pickups[box.id], prev, here)) continue;
              box.available = false;
              box.respawnAt = now + RESPAWN_MS;
              const behind = order(race.state).findIndex((r) => r.id === player.id);
              const prize = rollPickup(Math.random(), { holding: Boolean(player.item), behind });
              if (prize.item) { player.item = prize.item; send(ws, { type: "item", run: room.run, item: prize.item }); }
              else { race.coins[player.id] = (race.coins[player.id] ?? 0) + prize.coins; send(ws, { type: "coins", run: room.run, coins: race.coins[player.id], gained: prize.coins }); }
              publishRace(room);
            }
          }
          const events = advance(race.state, player.id, { x: position[0], z: position[2] }, (now - race.goAt) / 1000, cutId);
          if (events.some((e) => e.type === "finish") && !race.closeAt) race.closeAt = now + finishGraceMs;
          if (events.some((e) => e.type !== "gate")) publishRace(room);
          else if (events.length) send(ws, { type: "gate", run: room.run, next: race.state.racers[player.id].next, lap: race.state.racers[player.id].lap });
        }
        return;
      }
      case "use": {
        // Item use is checked and broadcast so everyone sees shields and bursts.
        const race = room.race;
        if (race?.phase !== "running" || m.run !== room.run || !ITEMS.includes(player.item)) return;
        const item = player.item;
        player.item = null;
        broadcast(room, { type: "effect", run: room.run, id: player.id, item, ms: DURATION[item] * 1000 });
        return;
      }
      case "loaded":
        if (room.phase === "driving" && m.run === room.run) { player.loaded = true; tickRace(room, now); }
        return;
      case "rematch":
        // Everyone present votes; the same track runs again with a fresh grid.
        if (room.race?.phase !== "results" || typeof m.vote !== "boolean") return;
        player.rematch = m.vote;
        if (connected(room).length >= 2 && connected(room).every((p) => p.rematch)) launch(room);
        else publishRace(room);
        return;
      case "car":
        if (room.phase !== "lobby" || !carIds.has(m.car)) return;
        player.car = m.car;
        if (typeof m.paint === "string" && /^#[a-f\d]{6}$/i.test(m.paint)) player.paint = m.paint;
        if (m.finish === "gloss" || m.finish === "matte") player.finish = m.finish;
        player.ready = false;
        review(room);
        return publish(room);
      case "ready":
        if (room.phase !== "lobby" || typeof m.ready !== "boolean") return;
        player.ready = m.ready;
        review(room);
        return publish(room);
      case "vote":
        if (room.phase !== "lobby" || !(m.region === null || regionIds.includes(m.region))) return;
        player.vote = m.region;
        return publish(room);
      case "report": {
        // Public lobbies have no host: a driver is removed once at least half of the other
        // connected drivers (and at least two) have reported them. Logged without names.
        if (!room.public) return error("Ask the lobby host to remove a driver.");
        const target = room.players.get(m.id);
        if (!target || target === player) return error("Choose another driver to report.");
        target.reportedBy.add(player.id);
        const others = connected(room).length - 1;
        console.log(`report: lobby ${room.code.slice(0, 4)}…, ${target.reportedBy.size}/${others} drivers`);
        if (target.reportedBy.size >= Math.max(2, Math.ceil(others / 2))) {
          send(target.ws, { type: "left", message: "Other drivers reported you, so you were removed from this lobby." });
          detach(room, target, true);
        } else send(ws, { type: "notice", message: "Report sent. Thank you." });
        return;
      }
    }
    if (room.public && m.type === "lobby" && room.race?.phase === "results") {
      toLobby(room);
      return publish(room);
    }
    if (room.public) return error("Public lobbies start automatically when everyone is ready.");
    if (room.host !== player.id) return error("Only the host can do that.");
    switch (m.type) {
      case "settings":
        if (room.phase !== "lobby" || !regionIds.includes(m.region) || !weathers.includes(m.weather) ||
          !hours.includes(m.hour) || !Number.isInteger(m.capacity) ||
          m.capacity < Math.max(2, room.players.size) || m.capacity > roomLimit)
          return error("Choose valid session settings and enough slots for everyone.");
        room.settings = { region: m.region, capacity: m.capacity, weather: m.weather, hour: m.hour,
          powerUps: typeof m.powerUps === "boolean" ? m.powerUps : room.settings.powerUps };
        for (const p of room.players.values()) p.ready = false;
        cancelCountdown(room);
        return publish(room);
      case "start":
        if (!canStart(room)) return error("At least two connected drivers must be ready.");
        beginCountdown(room);
        return publish(room);
      case "lobby":
        toLobby(room);
        return publish(room);
      case "remove": {
        const target = room.players.get(m.id);
        if (!target || target === player) return error("Choose another driver to remove.");
        send(target.ws, { type: "left", message: "The host removed you from the lobby." });
        detach(room, target, true);
        return;
      }
      default:
        return error("Unknown lobby action.");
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
    if (!room.players.size) { cancelCountdown(room); rooms.delete(code); continue; }
    if (changed) { electHost(room); review(room); publish(room); }
    if (room.phase !== "driving") continue;
    tickRace(room, now);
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
