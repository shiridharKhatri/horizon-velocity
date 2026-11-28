import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { cars } from '../src/config/cars.js';
import { makeCar } from '../src/engine/car.js';

describe('car asset pipeline', () => {
  it('matches wheel, paint and light mappings against the shipped GLB', () => {
    for (const car of cars) {
      const buffer = fs.readFileSync('public' + car.model);
      expect(buffer.toString('ascii', 0, 4)).toBe('glTF');
      expect(buffer.readUInt32LE(8)).toBe(buffer.length);
      const data = JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)));
      const names = data.nodes.map(n => n.name);
      for (const name of [...car.wheels, car.paintMesh, car.brakeMesh, car.headlightMesh]) expect(names).toContain(name);
      expect(new Set(car.wheels).size).toBe(4);
    }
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
