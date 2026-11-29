import { expect, it } from "vitest";
import { validPose } from "../src/online/protocol.js";

const pose = {
  seq: 4, cut: 0, position: [512, 805, 87], rotation: [0, 0, 0, 1],
  wheels: Array.from({ length: 4 }, () => [-.25, 200, .1]),
  lit: true, braking: false, wear: .4,
};

it("accepts map elevations and continuous wheel rotations", () => {
  expect(validPose(pose)).toBe(true);
});

it("rejects malformed or out-of-range vehicle state", () => {
  for (const fields of [
    { position: [0, Infinity, 0] }, { rotation: [0, 0, 0, 0] },
    { wheels: pose.wheels.slice(1) }, { wheels: Array(4).fill([4, 0, 0]) },
    { braking: "yes" }, { wear: 2 }, { seq: -1 }, { cut: .5 },
  ]) expect(validPose({ ...pose, ...fields })).toBe(false);
});
