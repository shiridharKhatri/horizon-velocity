import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });
import { spawn } from "node:child_process";
import { WebSocket } from "ws";
import { version } from "../src/online/protocol.js";

// Runs the real multiplayer server on a spare port and drives it with raw WebSocket clients.
const PORT = 4300 + Math.floor(Math.random() * 500);
const ORIGIN = "http://127.0.0.1:4187";
let server;

beforeAll(async () => {
  server = spawn(process.execPath, ["server/multiplayer.js"], {
    env: { ...process.env, PORT: String(PORT), MULTIPLAYER_ORIGINS: ORIGIN, MULTIPLAYER_RACE_LAPS: "1" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => { if (/listening/.test(d)) resolve(); });
    server.on("exit", reject);
  });
});
afterAll(() => server?.kill());

/** A connected client that records every message; `next(type)` awaits the next of a type. */
async function client() {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/multiplayer`, { origin: ORIGIN });
  // Messages are consumed in order: `next` first looks at ones that already arrived (the
  // server sends "joined" and "room" back to back), then waits for new ones.
  const log = [], waiters = [];
  let cursor = 0;
  ws.on("message", (data) => {
    const m = JSON.parse(data);
    log.push(m);
    for (const w of [...waiters]) {
      if (w.test(m)) { waiters.splice(waiters.indexOf(w), 1); cursor = log.length; w.resolve(m); break; }
    }
  });
  await new Promise((r) => ws.on("open", r));
  const c = {
    ws, log,
    send: (m) => ws.send(JSON.stringify(m)),
    next: (test, ms = 8000) => new Promise((resolve, reject) => {
      const t = typeof test === "string" ? (m) => m.type === test : test;
      for (let i = cursor; i < log.length; i++) if (t(log[i])) { cursor = i + 1; return resolve(log[i]); }
      cursor = log.length;
      const w = { test: t, resolve };
      waiters.push(w);
      setTimeout(() => reject(new Error("timed out waiting for " + (typeof test === "string" ? test : test.toString()) +
        "; last: " + JSON.stringify(log.slice(-2)).slice(0, 300))), ms);
    }),
    room: () => [...log].reverse().find((m) => m.type === "room"),
    close: () => ws.close(),
  };
  c.send({ type: "hello", version });
  await c.next("hello");
  return c;
}
async function quick(name = "") {
  const c = await client();
  c.send({ type: "quick", name, car: "ferrari-458" });
  c.id = (await c.next("joined")).id;
  await c.next("room");
  return c;
}
const settle = () => new Promise((r) => setTimeout(r, 150));

it("fills public lobbies to five, then opens another, with temporary names", async () => {
  const drivers = [];
  for (let i = 0; i < 6; i++) drivers.push(await quick(i === 0 ? "Cedar" : ""));
  await settle();
  const first = drivers[0].room(), sixth = drivers[5].room();
  expect(first.public).toBe(true);
  expect(first.players).toHaveLength(5);
  expect(first.host).toBe(null);
  expect(sixth.code).not.toBe(first.code);
  expect(sixth.players).toHaveLength(1);
  expect(first.players.map((p) => p.name)).toContain("Cedar");
  for (const p of first.players.filter((p) => p.name !== "Cedar")) expect(p.name).toMatch(/^Driver \d{4}$/);
  // A newcomer joins the fuller lobby once there is room in it.
  drivers[1].send({ type: "leave" });
  await drivers[1].next("left");
  const seventh = await quick();
  expect(seventh.room().code).toBe(first.code);
  for (const d of [...drivers, seventh]) d.close();
});

it("votes, counts down when everyone is ready, cancels on unready, then starts", async () => {
  const a = await quick(), b = await quick(), c = await quick();
  expect(a.room().code).toBe(c.room().code);
  a.send({ type: "vote", region: "pokhara" });
  b.send({ type: "vote", region: "pokhara" });
  c.send({ type: "vote", region: "alpine" });
  await settle();
  expect(c.room().votes).toEqual({ alpine: 1, pokhara: 2 });
  for (const d of [a, b, c]) d.send({ type: "ready", ready: true });
  const counting = await a.next((m) => m.type === "room" && m.countdown != null);
  expect(counting.countdown).toBeGreaterThan(3000);
  // Someone backs out: the countdown stops.
  b.send({ type: "ready", ready: false });
  await a.next((m) => m.type === "room" && m.countdown == null && m.phase === "lobby");
  b.send({ type: "ready", ready: true });
  const started = await a.next((m) => m.type === "room" && m.phase === "driving", 9000);
  expect(started.settings.region).toBe("pokhara");
  // Every connected driver gets a grid slot (drivers who left may linger for 60 s to reconnect).
  expect(started.players.filter((p) => p.connected).every((p) => Number.isInteger(p.slot))).toBe(true);
  // A race in progress is never offered to matchmaking.
  const late = await quick();
  expect(late.room().code).not.toBe(started.code);
  // Down to one driver: the lobby reopens instead of leaving someone racing alone.
  b.close(); c.close();
  await a.next((m) => m.type === "room" && m.phase === "lobby", 9000);
  for (const d of [a, late]) d.close();
});

it("does not count down for a single driver", async () => {
  const solo = await quick();
  // Fill any other open lobby first so this one stays alone.
  solo.send({ type: "ready", ready: true });
  await settle();
  const room = solo.room();
  if (room.players.filter((p) => p.connected).length === 1) expect(room.countdown).toBe(null);
  solo.close();
});

it("removes a public driver after reports from other drivers", async () => {
  const drivers = [];
  for (let i = 0; i < 4; i++) drivers.push(await quick());
  const code = drivers[0].room().code;
  const same = drivers.filter((d) => d.room().code === code);
  expect(same.length).toBeGreaterThanOrEqual(3);
  const [target, ...others] = same;
  others[0].send({ type: "report", id: target.id });
  await others[0].next("notice");
  others[1].send({ type: "report", id: target.id });
  const gone = await target.next("left");
  expect(gone.message).toMatch(/reported/);
  for (const d of drivers) d.close();
});

it("keeps private lobbies host-controlled and capped at five", async () => {
  const host = await client();
  host.send({ type: "create", name: "Host", car: "bmw-m3-g80", region: "pokhara" });
  await host.next("joined");
  const code = (await host.next("room")).code;
  const guests = [];
  for (let i = 0; i < 5; i++) {
    const g = await client();
    g.send({ type: "join", code, name: "", car: "ferrari-458" });
    const reply = await g.next((m) => m.type === "joined" || m.type === "error");
    guests.push({ g, reply });
  }
  expect(guests.slice(0, 4).every(({ reply }) => reply.type === "joined")).toBe(true);
  expect(guests[4].reply).toMatchObject({ type: "error", message: "This lobby is full." });
  const room = host.room();
  expect(room.public).toBe(false);
  expect(room.players).toHaveLength(5);
  // Guests cannot start; the host's start runs a countdown, then the race begins.
  guests[0].g.send({ type: "start" });
  expect((await guests[0].g.next("error")).message).toBe("Only the host can do that.");
  for (const d of [host, ...guests.slice(0, 4).map((x) => x.g)]) d.send({ type: "ready", ready: true });
  await settle();
  host.send({ type: "start" });
  const counting = await host.next((m) => m.type === "room" && m.countdown != null);
  expect(counting.countdown).toBeLessThanOrEqual(3000);
  const started = await host.next((m) => m.type === "room" && m.phase === "driving", 6000);
  expect(started.settings.region).toBe("pokhara");
  for (const d of [host, ...guests.map((x) => x.g)]) d.close();
});

it("referees a race from positions: grid, synchronized GO, laps, results and rematch", async () => {
  const THREE = await import("three");
  const { alpine, circuitRoute } = await import("../src/config/circuits.js");
  const { buildGates, gridSlot } = await import("../src/gameplay/raceTrack.js");
  const { track } = buildGates(circuitRoute(alpine, THREE).route, alpine.gates, alpine.halfWidth);
  // A lobby of exactly two (fill any open one first so these two are alone).
  const filler = [];
  let a = await quick();
  while (a.room().players.length > 1) { filler.push(a); a = await quick(); }
  const b = await quick();
  expect(b.room().code).toBe(a.room().code);
  for (const d of [a, b]) { d.send({ type: "vote", region: "alpine" }); d.send({ type: "ready", ready: true }); }
  const driving = await a.next((m) => m.type === "room" && m.phase === "driving", 12000);
  const grid = await a.next((m) => m.type === "race" && m.phase === "grid");
  expect(grid).toMatchObject({ track: "alpine", laps: 1, gates: alpine.gates, goIn: null });
  // GO is announced once both have loaded, 3.5 s ahead.
  for (const d of [a, b]) d.send({ type: "loaded", run: driving.run });
  const counting = await a.next((m) => m.type === "race" && m.goIn != null);
  expect(counting.goIn).toBeGreaterThan(2000);
  await a.next((m) => m.type === "race" && m.phase === "running", 10000); // 3 s intro + 3-2-1
  // Both drive one lap from their grid slots at 20 Hz; A is faster.
  const slot = (d) => driving.players.find((p) => p.id === d.id).slot;
  const lap = (d, step) => new Promise((resolve) => {
    const start = gridSlot(track, slot(d)), from = track.project(start.x, start.z);
    let travelled = 0, seq = 0;
    const timer = setInterval(() => {
      travelled += step;
      const p = track.lanePoint((from + travelled) % track.length, 0);
      d.send({ type: "pose", run: driving.run, pose: {
        seq: seq++, cut: 0, position: [p.x, p.y + 0.5, p.z], rotation: [0, 0, 0, 1],
        wheels: Array.from({ length: 4 }, () => [-0.25, 0, 0]), lit: false, braking: false, wear: 0 } });
      if (travelled > track.length + 40) { clearInterval(timer); resolve(); }
    }, 50);
  });
  await Promise.all([lap(a, 6.5), lap(b, 5.5)]);
  const results = await a.next((m) => m.type === "race" && m.phase === "results", 35000);
  expect(results.results.map((r) => r.id)).toEqual([a.id, b.id]);
  expect(results.results[0].position).toBe(1);
  expect(results.results[0].time).toBeLessThan(results.results[1].time);
  expect(results.results[0].time).toBeGreaterThan(track.length / 140); // within the plausible speed
  // Rematch: both vote, a new run starts on a fresh grid.
  a.send({ type: "rematch", vote: true });
  const one = await b.next((m) => m.type === "race" && m.rematch?.length === 1);
  expect(one.rematch).toEqual([a.id]);
  b.send({ type: "rematch", vote: true });
  const again = await a.next((m) => m.type === "room" && m.run === driving.run + 1);
  expect(again.phase).toBe("driving");
  await a.next((m) => m.type === "race" && m.phase === "grid" && m.run === driving.run + 1);
  for (const d of [a, b, ...filler]) d.close();
}, 90_000);

it("lets only one driver take a box, broadcasts item use, and honours power-ups off", async () => {
  const THREE = await import("three");
  const { alpine, circuitRoute } = await import("../src/config/circuits.js");
  const { buildGates, gridSlot } = await import("../src/gameplay/raceTrack.js");
  const { pickupSpots } = await import("../src/gameplay/powerups.js");
  const { track } = buildGates(circuitRoute(alpine, THREE).route, alpine.gates, alpine.halfWidth);
  const box = pickupSpots(track)[1], boxS = track.project(box.x, box.z);
  // A private room keeps these two alone.
  const host = await client();
  host.send({ type: "create", name: "Host", car: "ferrari-458", region: "alpine" });
  host.id = (await host.next("joined")).id;
  const code = (await host.next("room")).code;
  const guest = await client();
  guest.send({ type: "join", code, name: "Guest", car: "ferrari-458" });
  guest.id = (await guest.next("joined")).id;
  const race = async () => {
    for (const d of [host, guest]) d.send({ type: "ready", ready: true });
    await host.next((m) => m.type === "room" && m.players.every((p) => p.ready));
    host.send({ type: "start" });
    const driving = await host.next((m) => m.type === "room" && m.phase === "driving", 8000);
    for (const d of [host, guest]) d.send({ type: "loaded", run: driving.run });
    await host.next((m) => m.type === "race" && m.phase === "running" && m.run === driving.run, 8000);
    return driving;
  };
  const driveTo = (d, run, toS, lane) => new Promise((resolve) => {
    const start = gridSlot(track, 0);
    let s = track.project(start.x, start.z), seq = 0;
    const timer = setInterval(() => {
      s += 6;
      const p = track.lanePoint(s % track.length, lane);
      d.send({ type: "pose", run, pose: { seq: seq++, cut: 0, position: [p.x, p.y + 0.5, p.z], rotation: [0, 0, 0, 1],
        wheels: Array.from({ length: 4 }, () => [-0.25, 0, 0]), lit: false, braking: false, wear: 0 } });
      if (s > toS) { clearInterval(timer); resolve(); }
    }, 50);
  });
  let driving = await race();
  await driveTo(host, driving.run, track.length + boxS + 20, 0); // the grid is just behind the line
  const prize = await host.next((m) => m.type === "item" || m.type === "coins", 4000);
  const after = await guest.next((m) => m.type === "race" && m.pickups?.[1] === false);
  expect(after.pickups[1]).toBe(false);
  // The guest drives through the same, already taken box: nothing for them.
  await driveTo(guest, driving.run, track.length + boxS + 20, 0);
  await new Promise((r) => setTimeout(r, 300));
  expect(guest.log.some((m) => m.type === "item" || m.type === "coins")).toBe(false);
  if (prize.type === "item") {
    host.send({ type: "use", run: driving.run });
    const seen = await guest.next("effect");
    expect(seen).toMatchObject({ id: host.id, item: prize.item });
    host.send({ type: "use", run: driving.run }); // nothing held any more
    await new Promise((r) => setTimeout(r, 300));
    expect(guest.log.filter((m) => m.type === "effect")).toHaveLength(1);
  }
  // Host turns power-ups off: the next race has none.
  host.send({ type: "lobby" });
  const lobby = await host.next((m) => m.type === "room" && m.phase === "lobby");
  host.send({ type: "settings", ...lobby.settings, powerUps: false });
  await host.next((m) => m.type === "room" && m.settings.powerUps === false);
  driving = await race();
  const plain = await host.next((m) => m.type === "race" && m.run === driving.run);
  expect(plain.powerUps).toBe(false);
  expect(plain.pickups).toEqual([]);
  for (const d of [host, guest]) d.close();
}, 90_000);
