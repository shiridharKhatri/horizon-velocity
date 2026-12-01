import { expect, it } from "vitest";
import * as THREE from "three";
import { alpine, circuitRoute } from "../src/config/circuits.js";
import { buildGates } from "../src/gameplay/raceTrack.js";
import { onPad, padSpots, pickupSpots, rollPickup, touches } from "../src/gameplay/powerups.js";

const { track } = buildGates(circuitRoute(alpine, THREE).route, alpine.gates, alpine.halfWidth);

it("places three rows of three boxes and three pads on the road", () => {
  const spots = pickupSpots(track), pads = padSpots(track);
  expect(spots).toHaveLength(9);
  expect(pads).toHaveLength(3);
  for (const s of spots) {
    const c = track.sample(track.project(s.x, s.z));
    expect(Math.hypot(s.x - c.x, s.z - c.z)).toBeLessThan(alpine.halfWidth - 3);
  }
});

it("detects driving through a box and over a pad, not beside them", () => {
  const box = pickupSpots(track)[4], s = track.project(box.x, box.z);
  expect(touches(box, track.lanePoint(s - 3, 0), track.lanePoint(s + 3, 0))).toBe(true);
  expect(touches(box, track.lanePoint(s - 3, 5), track.lanePoint(s + 3, 5))).toBe(false);
  const pad = padSpots(track)[1];
  expect(onPad(pad, track.lanePoint(pad.s + 2, 1))).toBe(true);
  expect(onPad(pad, track.lanePoint(pad.s + 2, 4))).toBe(false);
  expect(onPad(pad, track.lanePoint(pad.s + 9, 0))).toBe(false);
});

it("gives items, coins when your hands are full, and more nitro to drivers behind", () => {
  expect(rollPickup(0.9, { holding: true })).toHaveProperty("coins");
  const share = (behind) => {
    let nitro = 0;
    for (let i = 0; i < 1000; i++) if (rollPickup(i / 1000, { behind }).item === "nitro") nitro++;
    return nitro;
  };
  expect(share(3)).toBeGreaterThan(share(0));
  const kinds = new Set(Array.from({ length: 1000 }, (_, i) => { const r = rollPickup(i / 1000); return r.item ?? "coins"; }));
  expect([...kinds].sort()).toEqual(["coins", "nitro", "repair", "shield"]);
});
