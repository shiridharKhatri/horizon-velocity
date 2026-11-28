import { it, expect, vi } from "vitest";
import {
  sanitize,
  defaults,
  readSave,
  save,
  checkpoints,
  crossed,
} from "../src/state.js";
it("recovers preferences and clamps render resolution", () => {
  expect(sanitize(null)).toEqual(defaults);
  expect(sanitize({ scale: 9, preset: "bad" })).toMatchObject({
    scale: 1.5,
    preset: "Medium",
  });
});
it("validates circuit progression", () => {
  expect(
    sanitize({ difficulty: "Insane", races: -3, wins: 9, bestLap: NaN }),
  ).toMatchObject({ difficulty: "Medium", races: 0, wins: 0, bestLap: 0 });
  expect(sanitize({ races: 4, wins: 2, difficulty: "Hard" })).toMatchObject({
    races: 4,
    wins: 2,
    difficulty: "Hard",
  });
});
it("round trips local preferences and recovers corrupt saves", () => {
  const mem = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k) => mem.get(k),
    setItem: (k, v) => mem.set(k, v),
  });
  save({ ...defaults, debug: true });
  expect(readSave().debug).toBe(true);
  mem.set("hv-save", "{");
  expect(readSave()).toEqual(defaults);
  vi.unstubAllGlobals();
});
it("places ordered gates around a full lap ending at start", () => {
  const route = Array.from({ length: 120 }, (_, i) => ({ x: i * 5, z: 10 }));
  const gates = checkpoints(route);
  expect(gates.length).toBe(12);
  expect(gates[11]).toEqual(route[0]);
  expect(crossed(route[0], gates[0])).toBe(false);
  expect(crossed(route[10], gates[0])).toBe(true);
});
