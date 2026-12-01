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
    sanitize({ races: -3, wins: 9, bestLap: NaN }),
  ).toMatchObject({ races: 0, wins: 0, bestLap: 0 });
  expect(sanitize({ races: 4, wins: 2 })).toMatchObject({
    races: 4,
    wins: 2,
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
it("starts weaker devices on Low and everything else on Medium", async () => {
  const { devicePreset } = await import("../src/state.js");
  expect(devicePreset({ userAgent: "Mozilla/5.0 (iPhone)", maxTouchPoints: 5, deviceMemory: 8, hardwareConcurrency: 8 })).toBe("Low");
  expect(devicePreset({ userAgent: "Mozilla/5.0 (Macintosh)", maxTouchPoints: 0, deviceMemory: 4, hardwareConcurrency: 8 })).toBe("Low");
  expect(devicePreset({ userAgent: "Mozilla/5.0 (Macintosh)", maxTouchPoints: 0, hardwareConcurrency: 4 })).toBe("Low");
  expect(devicePreset({ userAgent: "Mozilla/5.0 (Macintosh)", maxTouchPoints: 0, deviceMemory: 8, hardwareConcurrency: 10 })).toBe("Medium");
});
