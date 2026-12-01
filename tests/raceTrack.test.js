import { expect, it } from "vitest";
import * as THREE from "three";
import { alpine, circuitRoute } from "../src/config/circuits.js";
import { advance, buildGates, createRaceState, crossing, gridSlot, order } from "../src/gameplay/raceTrack.js";

const { route } = circuitRoute(alpine, THREE);
const { track, gates } = buildGates(route, alpine.gates, alpine.halfWidth);

/** Drive a racer along the centreline from distance `from`, sampling every `step` metres. */
function drive(race, id, from, metres, { step = 7, lane = 0, cut = 0, t0 = 0, speed = 60 } = {}) {
  const events = [];
  for (let d = 0; d <= metres; d += step) {
    const p = track.lanePoint((from + d) % track.length, lane);
    events.push(...advance(race, id, p, t0 + d / speed, cut));
  }
  return events;
}

it("counts a lap only when every gate is crossed in order", () => {
  const race = createRaceState({ gates, laps: 2, ids: ["a"] });
  const start = gridSlot(track, 0);
  const s0 = track.project(start.x, start.z);
  const events = drive(race, "a", s0, track.length + 30);
  expect(events.filter((e) => e.type === "gate")).toHaveLength(gates.length);
  expect(events.filter((e) => e.type === "lap")).toHaveLength(1);
  expect(race.racers.a.lap).toBe(1);
});

it("works at any speed or sample rate, across the road's width but not beside it", () => {
  const gate = gates[3];
  // 14 m between samples: 280 km/h at the 20 Hz pose rate, twice the plausibility limit.
  const before = track.lanePoint(gate.s - 7, 0), after = track.lanePoint(gate.s + 7, 0);
  expect(crossing(gate, before, after)).toBeGreaterThan(0);
  expect(crossing(gate, track.lanePoint(gate.s - 1, 6), track.lanePoint(gate.s + 1, 6))).toBeGreaterThan(0);
  expect(crossing(gate, track.lanePoint(gate.s - 1, 20), track.lanePoint(gate.s + 1, 20))).toBe(-1);
  expect(crossing(gate, after, before)).toBe(-1); // backwards does not count
});

it("ignores resets and teleports, and skipping a section cannot complete a lap", () => {
  const race = createRaceState({ gates, laps: 1, ids: ["a"] });
  drive(race, "a", track.length - 12, 40);
  expect(race.racers.a.next).toBe(0);
  // Teleport to just before the last gate: the jump itself is ignored (new cut) …
  drive(race, "a", gates.at(-1).s - 30, 50, { cut: 1, t0: 100 });
  // … and crossing the finish line without the other gates does not finish the lap.
  expect(race.racers.a.lap).toBe(0);
  expect(race.racers.a.finish).toBe(null);
  // A sample pair implying 500 km/h is ignored too.
  const fast = createRaceState({ gates, laps: 1, ids: ["b"] });
  advance(fast, "b", track.lanePoint(gates[0].s - 10, 0), 0, 0);
  advance(fast, "b", track.lanePoint(gates[0].s + 60, 0), 0.25, 0);
  expect(fast.racers.b.next).toBe(0);
});

it("orders finishers by time, then by progress and distance to the next gate", () => {
  const race = createRaceState({ gates, laps: 1, ids: ["a", "b", "c"] });
  const s0 = track.length - 12;
  drive(race, "a", s0, track.length + 30, { speed: 70 });
  drive(race, "b", s0, track.length + 30, { speed: 60 });
  drive(race, "c", s0, track.length / 2, { speed: 60 });
  expect(order(race).map((r) => r.id)).toEqual(["a", "b", "c"]);
  expect(race.racers.a.finish).toBeLessThan(race.racers.b.finish);
  expect(race.racers.c.finish).toBe(null);
});

it("places a staggered grid behind the start line, on the road", () => {
  const slots = [0, 1, 2, 3, 4].map((i) => gridSlot(track, i));
  for (const [i, s] of slots.entries()) {
    const along = track.project(s.x, s.z);
    expect(track.delta(along, 0)).toBeGreaterThan(0); // behind the line
    for (const other of slots.slice(i + 1)) expect(Math.hypot(s.x - other.x, s.z - other.z)).toBeGreaterThan(4);
  }
});

it("builds Pokhara's Lakeside Circuit from real streets: closed, raceable, gates and boxes on the road", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { pokhara } = await import("../src/config/circuits.js");
  const { pickupSpots } = await import("../src/gameplay/powerups.js");
  const manifest = JSON.parse(readFileSync("public/regions/pokhara/manifest.json", "utf8"));
  const route = manifest.circuit.route;
  expect(route.length).toBeGreaterThan(300);
  expect(route[0]).toEqual(route.at(-1)); // closed
  for (let i = 1; i < route.length; i++) expect(Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z)).toBeLessThan(5);
  const { track: t, gates: g } = buildGates(route, pokhara.gates, pokhara.halfWidth);
  expect(t.length).toBeGreaterThan(1500);
  expect(t.length).toBeLessThan(3500);
  // Every gate, box and grid slot is within a mapped carriageway (distance to a road centreline).
  const roads = [];
  for (const f of readdirSync("public/regions/pokhara/chunks")) {
    const c = JSON.parse(readFileSync("public/regions/pokhara/chunks/" + f, "utf8"));
    for (const r of c.roads) if (!["footway", "path", "pedestrian", "cycleway", "track"].includes(r.kind)) roads.push(r);
  }
  const onRoad = (p) => roads.some((r) => {
    for (let i = 0; i < r.pts.length - 2; i += 2) {
      const ax = r.pts[i], az = r.pts[i + 1], dx = r.pts[i + 2] - ax, dz = r.pts[i + 3] - az;
      const s = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(p.x - ax - dx * s, p.z - az - dz * s) <= r.width / 2 + 0.6) return true;
    }
    return false;
  });
  for (const p of [...g, ...pickupSpots(t, pokhara.pickupLanes), ...[0, 1, 2, 3, 4].map((i) => gridSlot(t, i))]) expect(onRoad(p)).toBe(true);
});
