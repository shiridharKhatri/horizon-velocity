import * as T from "three/webgpu";
import { carById } from "../config/cars.js";
import { makeCar } from "./car.js";
import { validPose } from "../online/protocol.js";
import { makeShieldBubble } from "./powerupVisuals.js";

const bufferMs = 160;
const drawRange = 240;
const lerp = T.MathUtils.lerp;
const fadeRange = .9;

export function vehicleFootprint(root) {
  const size = new T.Box3().setFromObject(root).getSize(new T.Vector3());
  return { width: size.x / 2, length: size.z / 2, height: size.y / 2 };
}

function footprintAxes(rotation, forward, side) {
  forward.set(0, 0, 1).applyQuaternion(rotation);
  forward.y = 0;
  if (forward.lengthSq() < 1e-6) {
    side.set(1, 0, 0).applyQuaternion(rotation);
    forward.set(-side.z, 0, side.x);
  }
  forward.normalize();
  side.set(forward.z, 0, -forward.x);
}

// The largest separating gap along either car's axes. A negative gap on every
// axis means the footprints overlap. Keep the vertical check for overpasses.
function footprintGap(a, b, axis, delta) {
  return Math.abs(delta.dot(axis)) -
    Math.abs(a.forward.dot(axis)) * a.size.length -
    Math.abs(a.side.dot(axis)) * a.size.width -
    Math.abs(b.forward.dot(axis)) * b.size.length -
    Math.abs(b.side.dot(axis)) * b.size.width;
}

function fadeMaterials(root) {
  const materials = new Map(), meshes = [];
  function copy(stock) {
    if (!materials.has(stock)) {
      const faded = stock.clone();
      // Keep opaque parts depth-tested during the fade. Glass keeps its own blending.
      if (!faded.transparent) faded.alphaHash = true;
      materials.set(stock, faded);
    }
    return materials.get(stock);
  }
  root.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.material) return;
    const stock = mesh.material;
    meshes.push({ mesh, stock, faded: Array.isArray(stock) ? stock.map(copy) : copy(stock) });
  });
  let fading = false;
  return {
    apply(opacity) {
      if (fading !== (opacity < 1)) {
        fading = opacity < 1;
        for (const { mesh, stock, faded } of meshes) mesh.material = fading ? faded : stock;
      }
      if (fading) {
        for (const [stock, faded] of materials) {
          faded.opacity = stock.opacity * opacity;
          faded.emissiveIntensity = stock.emissiveIntensity;
        }
      }
    },
    dispose() { for (const material of materials.values()) material.dispose(); },
  };
}

export function createRemoteCars(scene, host, warm = async () => {}) {
  const entries = new Map();
  const qa = new T.Quaternion(), qb = new T.Quaternion(), point = new T.Vector3();
  const localFootprint = { forward: new T.Vector3(), side: new T.Vector3(), size: null };
  const remoteFootprint = { forward: new T.Vector3(), side: new T.Vector3(), size: null };
  const separation = new T.Vector3();
  function overlapOpacity(local, pose, size) {
    separation.subVectors(pose.position, local.position);
    if (separation.lengthSq() > 49) return 1;
    remoteFootprint.size = size;
    footprintAxes(pose.quaternion, remoteFootprint.forward, remoteFootprint.side);
    const gap = Math.max(
      Math.abs(separation.y) - localFootprint.size.height - size.height,
      footprintGap(localFootprint, remoteFootprint, localFootprint.forward, separation),
      footprintGap(localFootprint, remoteFootprint, localFootprint.side, separation),
      footprintGap(localFootprint, remoteFootprint, remoteFootprint.forward, separation),
      footprintGap(localFootprint, remoteFootprint, remoteFootprint.side, separation),
    );
    return T.MathUtils.smoothstep(gap, 0, fadeRange);
  }
  function remove(id) {
    const entry = entries.get(id);
    entries.delete(id);
    entry.label.remove();
    entry.fade?.apply(1);
    entry.fade?.dispose();
    entry.car?.root.removeFromParent();
    entry.car?.dispose();
    entry.bubble?.userData.dispose?.();
  }
  function load(entry) {
    entry.loading = true;
    makeCar(carById(entry.info.car)).then((car) => {
      if (entries.get(entry.info.id) !== entry) return car.dispose();
      entry.car = car;
      entry.size = vehicleFootprint(car.root);
      car.paint(entry.info.paint, entry.info.finish);
      car.root.visible = false;
      car.root.name = "remote:" + entry.info.id;
      car.root.userData.vehicleName = car.name;
      car.root.traverse((o) => { if (o.isMesh) o.castShadow = false; });
      // Compile its shaders and upload it before it is ever shown (otherwise the first frame
      // it comes into view stalls for a second or more).
      return warm(car.root).then(() => {
        if (entries.get(entry.info.id) !== entry) return;
        scene.add(car.root);
        entry.loading = false;
      });
    }).catch(() => { entry.failed = true; entry.loading = false; });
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
    /**
     * In the lobby: build every other driver's car now, one at a time, so none has to load
     * (and freeze the game parsing a large model) after the race has started.
     */
    async prepare(players, self) {
      records(players, self);
      for (const e of [...entries.values()]) {
        if (e.car || e.loading || e.failed) continue;
        load(e);
        while (e.loading && entries.get(e.info.id) === e) await new Promise((r) => setTimeout(r, 50));
      }
    },
    /** A new run: forget old pose samples but keep the cars that are already built. */
    reset() {
      for (const e of entries.values()) {
        e.samples.length = e.offsets.length = 0;
        e.playhead = undefined; e.received = undefined; e.shieldUntil = 0;
        if (e.car) e.car.root.visible = false;
        e.label.hidden = true;
      }
    },
    /** Where the other drivers are (for the minimap): [{x, z}]. */
    positions() {
      const out = [];
      for (const e of entries.values()) if (e.car?.root.parent && e.received) out.push({ x: e.car.root.position.x, z: e.car.root.position.z });
      return out;
    },
    /** A race item used by another driver: show their shield bubble while it lasts. */
    effect(id, item, ms) {
      const entry = entries.get(id);
      if (!entry || item !== "shield") return;
      entry.shieldUntil = performance.now() + ms;
    },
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
    render(now, camera, local, size, showLabels) {
      localFootprint.size = size;
      footprintAxes(local.quaternion, localFootprint.forward, localFootprint.side);
      camera.updateMatrixWorld();
      for (const e of entries.values()) {
        const last = e.samples.at(-1);
        const near = last && now - e.received < 1500 &&
          point.fromArray(last.position).distanceToSquared(local.position) < drawRange ** 2;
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
        if (e.lit !== sample.lit) car.lights(e.lit = sample.lit, false);
        car.update(pose, sample.braking, pose.wheels[0].steering);
        const opacity = overlapOpacity(local, pose, e.size);
        car.root.visible = opacity > 0;
        // Shield bubble from a race item (created on first use, then reused).
        const shielded = (e.shieldUntil ?? 0) > now;
        if (shielded && !e.bubble) { e.bubble = makeShieldBubble(e.size); car.root.add(e.bubble); }
        if (e.bubble) e.bubble.visible = shielded;
        if (opacity > 0 && opacity < 1) e.fade ??= fadeMaterials(car.root);
        e.fade?.apply(opacity === 0 ? 1 : opacity);
        point.copy(pose.position);
        point.y += 1.8;
        point.project(camera);
        e.label.hidden = !showLabels || opacity < .5 ||
          Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || point.z < -1 || point.z > 1;
        if (!e.label.hidden)
          e.label.style.transform = `translate(${(point.x + 1) * host.clientWidth / 2}px, ${(1 - point.y) * host.clientHeight / 2}px) translate(-50%, -100%)`;
      }
    },
    dispose() { for (const id of entries.keys()) remove(id); },
  };
}
