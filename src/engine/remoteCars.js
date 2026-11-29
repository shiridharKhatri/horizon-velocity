import * as T from "three/webgpu";
import { carById } from "../config/cars.js";
import { makeCar } from "./car.js";
import { validPose } from "../online/protocol.js";

const bufferMs = 160;
const drawRange = 240;
const lerp = T.MathUtils.lerp;

export function createRemoteCars(scene, host) {
  const entries = new Map();
  const qa = new T.Quaternion(), qb = new T.Quaternion(), point = new T.Vector3();
  function remove(id) {
    const entry = entries.get(id);
    entries.delete(id);
    entry.label.remove();
    entry.car?.root.removeFromParent();
    entry.car?.dispose();
  }
  function load(entry) {
    entry.loading = true;
    makeCar(carById(entry.info.car)).then((car) => {
      if (entries.get(entry.info.id) !== entry) return car.dispose();
      entry.car = car;
      entry.loading = false;
      car.paint(entry.info.paint, entry.info.finish);
      car.root.visible = false;
      car.root.name = "remote:" + entry.info.id;
      car.root.userData.vehicleName = car.name;
      car.root.traverse((o) => { if (o.isMesh) o.castShadow = false; });
      scene.add(car.root);
    }).catch(() => { entry.failed = true; });
  }
  function records(players, self) {
    const present = new Map(players.filter((p) => p.connected && p.id !== self).map((p) => [p.id, p]));
    for (const [id, entry] of entries) {
      if (present.get(id)?.car !== entry.info.car) remove(id);
    }
    for (const [id, info] of present) {
      if (entries.has(id)) continue;
      const label = document.createElement("span");
      label.className = "remoteDriver";
      label.textContent = info.name;
      label.hidden = true;
      host.appendChild(label);
      entries.set(id, {
        label, info, samples: [], offsets: [],
        pose: { position: new T.Vector3(), quaternion: new T.Quaternion(),
          wheels: Array.from({ length: 4 }, () => ({})) },
      });
    }
  }
  return {
    records,
    receive(states) {
      const now = performance.now();
      for (const s of states) {
        const entry = entries.get(s.id);
        if (!entry || !validPose(s) || !Number.isFinite(s.time)) continue;
        const { samples, offsets } = entry;
        const prev = samples.at(-1);
        if (prev && (s.generation < prev.generation ||
          (s.generation === prev.generation && (s.seq <= prev.seq || s.time < prev.time)))) continue;
        if (prev?.generation !== s.generation || now - (entry.received ?? now) > 900) {
          samples.length = offsets.length = 0;
          entry.playhead = undefined;
        }
        samples.push(s);
        offsets.push(now - s.time);
        if (samples.length > 32) samples.shift();
        if (offsets.length > 40) offsets.shift();
        entry.received = now;
      }
    },
    render(now, camera, local, showLabels) {
      camera.updateMatrixWorld();
      for (const e of entries.values()) {
        const last = e.samples.at(-1);
        const near = last && now - e.received < 1500 &&
          point.fromArray(last.position).distanceToSquared(local) < drawRange ** 2;
        if (!near || !e.car) {
          if (e.car) e.car.root.visible = false;
          e.label.hidden = true;
          if (near && !e.loading && !e.failed) load(e);
          continue;
        }
        const target = now - Math.min(...e.offsets) - bufferMs;
        const at = e.playhead = Math.min(last.time, Math.max(e.playhead ?? target, target));
        while (e.samples.length > 2 && e.samples[1].time <= at) e.samples.shift();
        const [a, b = a] = e.samples;
        const t = b.time > a.time ? T.MathUtils.clamp((at - a.time) / (b.time - a.time), 0, 1) : 0;
        const { pose, car } = e;
        pose.position.fromArray(a.position).lerp(point.fromArray(b.position), t);
        pose.quaternion.copy(qa.fromArray(a.rotation).normalize()).slerp(qb.fromArray(b.rotation).normalize(), t);
        pose.wheels.forEach((w, i) => {
          w.y = lerp(a.wheels[i][0], b.wheels[i][0], t);
          w.rotation = lerp(a.wheels[i][1], b.wheels[i][1], t);
          w.steering = lerp(a.wheels[i][2], b.wheels[i][2], t);
        });
        const sample = t < .5 ? a : b;
        car.root.userData.wear = lerp(a.wear, b.wear, t);
        if (e.lit !== sample.lit) car.lights(e.lit = sample.lit);
        car.update(pose, sample.braking, pose.wheels[0].steering);
        car.root.visible = true;
        point.copy(pose.position);
        point.y += 1.8;
        point.project(camera);
        e.label.hidden = !showLabels || pose.position.distanceToSquared(local) < 12 ||
          Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || point.z < -1 || point.z > 1;
        if (!e.label.hidden)
          e.label.style.transform = `translate(${(point.x + 1) * host.clientWidth / 2}px, ${(1 - point.y) * host.clientHeight / 2}px) translate(-50%, -100%)`;
      }
    },
    dispose() { for (const id of entries.keys()) remove(id); },
  };
}
