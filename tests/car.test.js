import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { cars } from '../src/config/cars.js';
import { makeCar } from '../src/engine/car.js';

describe('car asset pipeline', () => {
  it('matches wheel, paint and light mappings against each shipped GLB', () => {
    for (const car of cars) {
      const buffer = fs.readFileSync('public' + car.model);
      expect(buffer.toString('ascii', 0, 4)).toBe('glTF');
      expect(buffer.readUInt32LE(8)).toBe(buffer.length);
      const data = JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)));
      const nodeNames = new Set((data.nodes || []).map(n => n.name).filter(Boolean));
      const matNames = new Set((data.materials || []).map(m => m.name).filter(Boolean));
      const splitTargets = new Set();
      for (const s of car.splitAxles || []) {
        expect(nodeNames.has(s.source)).toBe(true);
        for (const n of s.names) splitTargets.add(n);
      }
      expect(car.wheels.length).toBe(4);
      for (const entry of car.wheels) {
        const list = Array.isArray(entry) ? entry : [entry];
        expect(list.length).toBeGreaterThan(0);
        for (const name of list) expect(nodeNames.has(name) || splitTargets.has(name)).toBe(true);
      }
      for (const field of ['paintMesh', 'brakeMesh', 'headlightMesh', 'glassMesh']) {
        const val = car[field];
        for (const n of Array.isArray(val) ? val : val ? [val] : []) expect(nodeNames.has(n)).toBe(true);
      }
      for (const field of ['paintMaterial', 'brakeMaterial', 'headlightMaterial', 'glassMaterial']) {
        const val = car[field];
        for (const m of Array.isArray(val) ? val : val ? [val] : []) expect(matNames.has(m)).toBe(true);
      }
      expect(car.sound?.orders?.length).toBe(4);
      expect(car.sound?.rpmScale).toBeGreaterThan(0);
    }
    expect(new Set(cars.map(c => JSON.stringify(c.sound.orders))).size).toBe(cars.length);
  });
  it('creates a drivable procedural car when a model fails to load', async () => {
    const car = await makeCar({ ...cars[0], model: 'unknown-protocol://missing-car' });
    expect(car.fallback).toBe(true);
    expect(car.root.getObjectByName('wheel_fl')).toBeTruthy();
    car.lights(true);
    car.paint('#cc2200');
    car.dispose();
  });
});
