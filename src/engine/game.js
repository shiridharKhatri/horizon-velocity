import RAPIER from "@dimforge/rapier3d-compat";
import * as T from "three/webgpu";
import { createPhysics } from "./physics.js";
import { Input } from "./input.js";
import { makeWorld } from "./world.js";
import { makeGeoWorld } from "./geoworld.js";
import { regionById } from "../config/regions.js";
import { carById } from "../config/cars.js";
import { makeCar } from "./car.js";
import { atmosphere } from "./atmosphere.js";
import { MotorSound } from "./audio.js";
import { checkpoints } from "../state.js";
import { createTrack } from "../gameplay/track.js";
import { createRace, updateRace } from "../gameplay/race.js";
import { circuit } from "../config/race.js";
import { createRemoteCars } from "./remoteCars.js";
import { snapshotInterval } from "../online/protocol.js";
import { createPhysicsDebug } from "./physicsDebug.js";
import { createCameraRig, cameraViews } from "./camera.js";
import { createRenderPipeline } from "./render.js";
import { createGrass } from "./grass.js";
import { createEffects } from "./effects.js";

export async function createGame(host, settings, emit) {
  const scene = new T.Scene(),
    region = regionById(settings.region),
    geo = region.kind === "geo",
    // Real regions show peaks 30–45 km away. A reversed depth buffer broke shadow
    // sampling (roads rendered black), so use a 0.5 m near plane instead: still sub-cm
    // depth precision within 300 m of the camera.
    camera = new T.PerspectiveCamera(56, 1, geo ? 0.5 : 0.12, geo ? 90000 : 4800);
  // ?webgl forces the WebGL 2 fallback (browsers without WebGPU use it automatically).
  const renderer = new T.WebGPURenderer({ antialias: true, alpha: false, forceWebGL: new URLSearchParams(location.search).has("webgl") });
  let climate,
    grip = 1,
    adaptiveScale = 1,
    nextAdapt = 3,
    physics,
    world,
    car,
    input,
    frame,
    observer,
    mode = "paused",
    view = 0,
    lit = false,
    acc = 0,
    last = 0,
    hudTime = 0,
    race = null,
    online = null,
    unsubscribe,
    poseSeq = 0,
    poseCut = 0,
    lastSent = -Infinity,
    playerS = 0,
    orbit = 0.9,
    zoom = 6,
    map = { orbit: 0, tilt: 0.95, distance: 700 },
    driveZoom = 0,
    clock = 0,
    disposed = false,
    frame_ = null,
    grass = null,
    effects = null,
    inspection = null,
    impactCount = 0,
    physicsMs = 0,
    wear = 0;
  const audio = new MotorSound(),
    q = new T.Quaternion(),
    viewSize = new T.Vector2();
  const remotes = createRemoteCars(scene, host);
  function dispose() {
    disposed = true;
    cancelAnimationFrame(frame);
    observer?.disconnect();
    input?.dispose();
    unsubscribe?.();
    remotes.dispose();
    audio.dispose();
    climate?.dispose();
    frame_?.dispose();
    grass?.dispose();
    effects?.dispose();
    inspection?.dispose();
    if (globalThis.__hv?.physics === physics) delete globalThis.__hv;
    world?.dispose();
    car?.dispose();
    physics?.dispose();
    renderer.domElement.remove();
    renderer.dispose();
  }
  try {
    let vehicle = carById(settings.car);
    let switchingCar = Promise.resolve();
    let carToken = null;
    await renderer.init();
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    host.appendChild(renderer.domElement);
    physics = await createPhysics({ handling: vehicle.handling });
    world = geo
      ? await makeGeoWorld(scene, physics, region)
      : await makeWorld(scene, physics);
    // Put the car where the region starts (the mapped road for real regions).
    const home = () =>
      world.spawn ? physics.reset(world.spawn) : physics.reset();
    car = await makeCar(vehicle);
    audio.setProfile(vehicle.sound);
    scene.add(car.root);
    const light = new T.DirectionalLight(0xffe4c5, 3.4);
    light.shadow.camera.near = 1;
    light.shadow.camera.far = 600;
    // Low fill light: image-based lighting from the HDRI provides most of the ambient.
    const ambient = new T.HemisphereLight(0xcde1ff, 0x5b5a40, 0.35);
    scene.add(light, light.target, ambient);
    climate = atmosphere(scene, light, ambient);
    // Development-only inspection handle (stripped from production builds).
    if (import.meta.env?.DEV) globalThis.__hv = { scene, camera, physics, RAPIER, get world() { return world }, get car() { return car } };
    frame_ = createRenderPipeline(renderer, scene, camera, light);
    grass = createGrass(scene, world.heightAt, world.grassAllowed);
    effects = createEffects(scene);
    const carVelocity = new T.Vector3(),
      hitPoint = new T.Vector3(),
      hitNormal = new T.Vector3();
    // Collisions from the last physics step: dents, sparks, sound, shake, broken props.
    function crashes() {
      const hitPose = physics.pose(1);
      const events = hitPose.events;
      if (!events.length) return;
      car.root.position.copy(hitPose.position);
      car.root.quaternion.copy(hitPose.quaternion);
      carVelocity.copy(physics.body.linvel());
      const volume = settings.muted ? 0 : settings.volume * settings.effectsVolume;
      for (const e of events) {
        if (e.type === "hit") {
          const at = world.breakMarker(e.handle, carVelocity);
          if (!at) continue;
          hitPoint.set(at.x, at.y, at.z);
          effects.scatter(hitPoint, carVelocity);
          audio.impact(4, volume, "plastic");
          wear = Math.min(1, wear + 0.004 * settings.damageIntensity);
          continue;
        }
        if (e.severity < 2.2) continue;
        hitPoint.set(e.point.x, e.point.y, e.point.z);
        hitNormal.set(e.normal.x, e.normal.y, e.normal.z);
        impactCount++;
        const pan = -car.root.worldToLocal(hitPoint.clone()).x;
        const material = e.surface || "metal";
        for (const glass of car.impact(hitPoint, hitNormal, e.severity * settings.damageIntensity)) {
          effects.shatter(glass, carVelocity);
          audio.glass(volume, pan);
        }
        effects.impact(hitPoint, carVelocity, e.severity, material);
        audio.impact(e.severity, volume, material, pan);
        rig.shake(Math.min(0.3, e.severity * 0.018));
        wear = Math.min(1, wear + e.severity * 0.006 * settings.damageIntensity);

        emit("crash", { severity: e.severity, damage: wear });
      }
    }
    function resize() {
      const w = host.clientWidth || innerWidth,
        h = host.clientHeight || innerHeight;
      renderer.setPixelRatio(
        Math.min(devicePixelRatio, 1920 / w, 1080 / h) *
          settings.scale *
          adaptiveScale,
      );
      renderer.setSize(w, h);
      if (camera.view?.enabled) camera.setViewOffset(w, h, -w * 0.2, h * 0.05, w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    function configure(s) {
      settings = s;
      input?.configure(s);
      physics.setDrivingMode(s.drivingMode);
      physics.setAssistance(s.assistance);
      physics.setAutomatic(s.automatic);
      if (s.physicsDebug && !inspection) inspection = createPhysicsDebug(scene, physics);
      if (!s.physicsDebug && inspection) { inspection.dispose(); inspection = null; }
      adaptiveScale = 1;
      resize();
      frame_.configure(s.preset);
      grass.setDensity(s.preset);
      world.setShadowRange?.(frame_.shadowRange);
      world.setQuality?.(s.preset);
      world.setReflectionCamera?.(camera);
      if (s.car && carById(s.car).id !== vehicle.id) switchCar(s.car);
      car.paint(s.paint, s.finish);
    }
    function switchCar(id) {
      const nextSpec = carById(id);
      if (nextSpec.id === vehicle.id && !carToken) return switchingCar;
      const token = Symbol();
      carToken = token;
      switchingCar = makeCar(nextSpec).then((next) => {
        if (disposed || carToken !== token) {
          next.dispose();
          return;
        }
        carToken = null;
        scene.remove(car.root);
        car.dispose();
        car = next;
        vehicle = nextSpec;
        physics.setWheelLayout?.(nextSpec.handling?.track, nextSpec.handling?.wheelbase);
        scene.add(car.root);
        audio.setProfile(nextSpec.sound);
        car.paint(settings.paint, settings.finish);
        car.lights(lit);
      });
      return switchingCar;
    }
    observer = new ResizeObserver(resize);
    observer.observe(host);
    function action(key) {
      if (mode === "drive" && key === "camera") {
        view = (view + 1) % cameraViews.length;
        rig.cut();
      }
      else if (mode === "drive" && key === "reset") {
        let candidate;
        if (race) {
          const at = track.sample(playerS, spot);
          candidate = { position: { x: at.x, y: at.y + 0.8, z: at.z }, yaw: at.yaw };
          if (!physics.canRecoverAt(candidate)) candidate = world.nearestRoad?.(at);
        } else {
          const pose = physics.pose(1), q = pose.quaternion;
          const heading = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
          candidate = world.nearestRoad?.(pose.position, heading);
        }
        if (!candidate && world.nearestRoad) return;
        physics.reset(candidate);
        poseCut++;
        car.repair();
        wear = 0;
        input.clear();
        acc = 0;
        rig.cut();
      } else if (mode === "drive" && (key === "shiftUp" || key === "shiftDown")) {
        physics.shiftGear(key === "shiftUp" ? 1 : -1);
      } else if (key === "lights") {
        car.lights((lit = !lit));
      } else emit("action", key);
    }
    input = new Input(action);
    const rig = createCameraRig(camera);
    configure(settings);
    // Distance from the car to the first solid object along the line to the camera.
    const clipRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    function cameraClip(from, to) {
      const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
      const length = Math.hypot(dx, dy, dz) || 1;
      Object.assign(clipRay.origin, { x: from.x, y: from.y, z: from.z });
      Object.assign(clipRay.dir, { x: dx / length, y: dy / length, z: dz / length });
      // Terrain is handled by the rig's ground clearance; testing it here as well made the
      // camera snap in and out on slopes, which looked like the car jittering.
      const hit = physics.world.castRay(clipRay, length, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, physics.body,
        (c) => c.shape.type !== RAPIER.ShapeType.HeightField);
      return hit ? hit.timeOfImpact : length;
    }
    const gates = checkpoints(world.route);
    // Real regions have no race route yet; races run on Alpine Frontier.
    const track = world.route.length ? createTrack(world.route) : null,
      spot = {},
      holdStill = { throttle: 0, brake: 0, steer: 0, handbrake: true };
    const solo = {};
    function finishRace() {
      const r = race.racers.player;
      if (race.kind === "trial") emit("finish", r.finish);
      else
        emit("raceFinish", {
          kind: "circuit",
          time: r.finish,
          bestLap: Math.min(...r.lapTimes),
          lapTimes: r.lapTimes,
        });
    }
    const marker = new T.Mesh(
      new T.TorusGeometry(7, 0.15, 8, 48),
      new T.MeshBasicMaterial({ color: 0xfbc85e }),
    );
    scene.add(marker);
    // 3D map: a gold arrow over the car, sized to stay readable from any height.
    const mapArrow = new T.Mesh(
      new T.ConeGeometry(1, 2.6, 3).rotateX(Math.PI / 2),
      new T.MeshBasicMaterial({ color: 0xffc959, depthTest: false, transparent: true }),
    );
    mapArrow.renderOrder = 10;
    mapArrow.visible = false;
    scene.add(mapArrow);
    function tick(now) {
      if (disposed) return;
      if (mode === "menu" || document.hidden) {
        last = 0;
        frame = requestAnimationFrame(tick);
        return;
      }
      try {
        const rawMs = last ? now - last : 16.7;
        const dt = Math.min(rawMs / 1000, 0.12);
        last = now;
        clock += dt;
        const sampled = input.sample(dt || 1 / 60);
        const control = race?.phase === "countdown" ? holdStill : sampled;
        if (mode === "drive") {
          acc += dt;
          while (acc >= 1 / 60) {
            const startStep = inspection ? performance.now() : 0;
            physics.step(1 / 60, control, grip);
            if (inspection) physicsMs = performance.now() - startStep;
            crashes();
            const posNow = physics.pose(1).position;
            const terrainY = world.heightAt?.(posNow.x, posNow.z);
            if (
              world.underwater?.(posNow) ||
              world.outOfBounds?.(posNow) ||
              (Number.isFinite(terrainY) && posNow.y < terrainY - 8)
            ) {
              const at = world.nearestRoad(posNow);
              if (at) { physics.reset(at); poseCut++; rig.cut(); }
            }
            acc -= 1 / 60;
            if (race && race.phase !== "finished") {
              const now = physics.pose(1).position;
              playerS = track.project(now.x, now.z, playerS);
              solo.player = now;
              for (const event of updateRace(race, 1 / 60, solo))
                if (event.type === "finish" && event.id === "player") finishRace();
            }
          }
        }
        const pose = physics.pose(acc * 60),
          p = pose.position;
        car.root.position.copy(p);
        car.root.quaternion.copy(pose.quaternion);
        car.update(
          pose,
          control.brake > 0.08,
          control.steer,
          mode === "drive" ? dt : 0,
        );
        world.update(p, clock);
        const contact = pose.wheels.find(w => w.contact);
        let surface = contact ? world.surfaceAt?.(contact.hit.x, contact.hit.z) || "asphalt" : "air";
        if (settings.weather.endsWith("rain")) {
          if (surface === "asphalt" || surface === "concrete") surface = "wet";
          if (surface === "dirt") surface = "mud";
        }
        if (contact && mode === "drive") {
          carVelocity.copy(physics.body.linvel());
          effects.surface(contact.hit, carVelocity, surface, dt);
        }
        audio.surface(pose.speed, surface, mode === "drive" && !settings.muted ? settings.volume * settings.effectsVolume : 0, pose.slip);
        inspection?.update(clock, pose);
        grass.update(camera.position);
        effects.update(mode === "drive" ? dt : 0, world.heightAt);
        if (online && now - lastSent >= snapshotInterval) {
          lastSent = now;
          online.client.pose(online.run, {
            seq: poseSeq++, cut: poseCut, position: p.toArray(), rotation: pose.quaternion.toArray(),
            wheels: pose.wheels.map((w) => [w.y, w.rotation, w.steering]),
            braking: control.brake > .08, lit, wear,
          });
        }
        q.copy(pose.quaternion);
        // The menu shows the car on a slow cinematic orbit, framed right of the menu column.
        if (mode === "showcase") orbit += (dt || 0) * 0.07;
        const framed = mode === "showcase";
        if (framed !== !!camera.view?.enabled) {
          const size = renderer.getSize(viewSize);
          if (framed) camera.setViewOffset(size.x, size.y, -size.x * 0.2, size.y * 0.05, size.x, size.y);
          else camera.clearViewOffset();
        }
        rig.update(dt || 1 / 60, pose, {
          mode: mode === "showcase" ? "garage" : mode,
          view,
          orbit: mode === "map" ? map.orbit : orbit,
          zoom: mode === "showcase" ? 8.6 : mode === "map" ? map.distance : zoom,
          tilt: map.tilt,
          groundAt: world.heightAt,
          clip: cameraClip,
          cameraDistance: Math.max(3.5, Math.min(12, settings.cameraDistance + driveZoom)),
          cameraHeight: settings.cameraHeight,
          cameraSensitivity: settings.cameraSensitivity,
          reducedMotion: settings.reducedMotion,
        });
        if (online) remotes.render(now, camera, p, mode === "drive");
        if (mapArrow.visible) {
          const size = map.distance * 0.018, f = mapArrow.userData.f ??= new T.Vector3();
          f.set(0, 0, 1).applyQuaternion(pose.quaternion);
          mapArrow.scale.setScalar(size);
          mapArrow.position.set(p.x, p.y + 3 + size * 1.5, p.z);
          mapArrow.rotation.set(0, Math.atan2(f.x, f.z), 0);
        }
        grip =
          climate.update(settings, p, dt, clock) *
          (world.gripAt?.(p.x, p.z) ?? 1);
        if (settings.adaptive && clock > nextAdapt) {
          nextAdapt = clock + 3;
          const next = Math.min(
            1,
            Math.max(
              0.85,
              adaptiveScale + (frameMs > 24 ? -0.05 : frameMs < 17.5 ? 0.05 : 0),
            ),
          );
          if (next !== adaptiveScale) {
            adaptiveScale = next;
            resize();
          }
        }
        marker.visible = !!race && race.phase !== "finished";
        if (marker.visible) {
          const cp = gates[race.racers.player.next];
          marker.position.set(cp.x, (cp.y || 0) + 2, cp.z);
        }
        audio.update(
          pose.rpm,
          mode === "drive" && !settings.muted ? settings.volume : 0,
          control.throttle,
        );
        audio.scrape(
          mode === "drive" ? pose.scrape : null,
          settings.muted ? 0 : settings.volume * (settings.effectsVolume ?? 1),
        );
        frame_.render();
        hudTime += dt;
        if (hudTime >= 0.12) {
          emit("hud", {
            recoveryReason: pose.recoveryReason,
            diagnostics: inspection && [
              surface + " · " + physicsMs.toFixed(2) + " ms physics · " + impactCount + " impacts",
              "Wheel travel (mm)  " + pose.wheels.map(w => w.contact ? Math.round(w.compression * 1000) : "air").join(" / "),
              "Body up  " + (1 - 2 * (q.x * q.x + q.z * q.z)).toFixed(2),
            ].join("\n"),
            speed: pose.speed,
            gear: pose.gear,
            rpm: pose.rpm,
            x: p.x,
            z: p.z,
            heading: Math.atan2(
              2 * (q.w * q.y + q.x * q.z),
              1 - 2 * (q.x * q.x + q.y * q.y),
            ),
            damage: wear,
            fps: Math.round(1000 / (frameMs || 17)),
            ms: frameMs,
            calls: renderer.info.render.drawCalls,
            tris: renderer.info.render.triangles,
            chunks: world.activeChunks,
            bodies: physics.world.bodies.len(),
            backend: renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2",
            resolution:
              renderer.domElement.width + " × " + renderer.domElement.height,
            race: race && {
              kind: race.kind,
              phase: race.phase,
              countdown: Math.ceil(race.countdown),
              time: race.time,
              gate: race.racers.player.next + 1,
              cp: gates[race.racers.player.next],
              gates: gates.length,
              lap: Math.min(race.racers.player.lap + 1, race.laps),
              laps: race.laps,
            },
            view,
          });
          hudTime = 0;
        }
        frameMs = frameMs * 0.91 + rawMs * 0.09;
        frame = requestAnimationFrame(tick);
      } catch (e) {
        audio.update(0, 0);
        audio.scrape(null, 0);
        emit("error", e.message);
      }
    }
    let frameMs = 16.7;
    frame = requestAnimationFrame(tick);
    return {
      route: world.route,
      roads: world.roads,
      lakes: world.lakes,
      region: region.id,
      toGeo: world.toGeo,
      get car() { return vehicle.id; },
      get name() { return car.name; },
      whenCarReady: () => switchingCar,
      configure,
      dispose,
      online(client, room, self) {
        const run = room?.phase === "driving" ? room.run : null;
        if (run !== (online?.run ?? null)) {
          unsubscribe?.();
          unsubscribe = null;
          remotes.dispose();
          online = run === null ? null : { client, run };
          if (online) unsubscribe = client.subscribe(remotes.receive);
        }
        if (online) remotes.records(room.players, self);
      },
      action,
      mode(v) {
        if (v === "showcase" && mode !== "showcase") {
          // Park at the start line for the menu backdrop.
          race = null;
          home();
          for (let i = 0; i < 90; i++) physics.step(1 / 60, {}, 1);
          rig.cut();
          orbit = 2.4;
        }
        mode = v;
        input.clear();
        acc = 0;
        if (v === "map") {
          // Open looking the way the car faces, from behind and above.
          const q = physics.pose(1).quaternion;
          const f = new T.Vector3(0, 0, 1).applyQuaternion(q);
          map.orbit = Math.atan2(-f.x, -f.z);
          rig.cut();
        } else if (mode === "map") rig.cut();
        mapArrow.visible = v === "map";
        world.setMapView?.(v === "map");
        if (v === "drive") audio.start();
        if (v === "paused") { audio.update(0, 0); audio.scrape(null, 0); }
      },
      /** kind: false for free roam, "trial" or "circuit". */
      async start(kind, slot) {
        if (!world.route.length) kind = false; // races need a route (Alpine Frontier)
        home();
        // Real regions: ?at=lat,lon[,heading°] starts the car at those coordinates.
        const at = new URLSearchParams(location.search).get("at")?.split(",").map(Number);
        if (slot == null && world.toLocal && at?.length >= 2 && at.every(Number.isFinite)) {
          const p = world.toLocal(at[0], at[1]);
          await world.prepare(p.x, p.z);
          if (disposed) return;
          const yaw = Math.PI - ((at[2] || 0) * Math.PI) / 180; // compass heading: 0 = north
          physics.reset({ position: { x: p.x, y: world.heightAt(p.x, p.z) + 1.2, z: p.z }, yaw });
        }
        if (slot > 0 && track) {
          const p = track.sample(slot * 8);
          physics.reset({ position: { x: p.x, y: p.y + .8, z: p.z }, yaw: p.yaw });
        } else if (slot > 0 && world.spawn && world.nearestRoad) {
          const { position, yaw } = world.spawn;
          const at = world.nearestRoad({
            x: position.x + Math.sin(yaw) * slot * 8, z: position.z + Math.cos(yaw) * slot * 8,
          }, yaw);
          if (at) {
            await world.prepare(at.position.x, at.position.z);
            if (disposed) return;
            physics.reset(at);
          }
        }
        poseCut++;
        car.repair();
        wear = 0;
        physics.setDamage(0);
        view = 0;
        rig.cut();
        playerS = 0;
        if (kind === "circuit") {
          race = createRace({
            kind,
            gates,
            laps: circuit.laps,
            countdown: circuit.countdown,
            ids: ["player"],
          });
        } else {
          race = kind ? createRace({ kind: "trial", gates, laps: 1 }) : null;
        }
      },
      look(dx, dy) {
        if (mode === "drive") rig.look(dx, dy, settings.cameraSensitivity);
        else orbit += dx * 0.012;
      },
      zoomMap(delta) {
        map.distance = Math.max(60, Math.min(3200, map.distance * Math.exp(delta * 0.0012)));
      },
      orbit(dx, dy) {
        if (mode === "map") {
          map.orbit -= dx * 0.006;
          map.tilt = Math.max(0.35, Math.min(1.5, map.tilt + dy * 0.004));
          return;
        }
        orbit += dx * 0.012;
        if (mode === "drive") driveZoom = Math.max(-1.8, Math.min(4.2, driveZoom + dy * 0.005));
        else zoom = Math.max(3, Math.min(12, zoom + dy * 0.012));
      },
      capture() {
        frame_.render();
        const a = document.createElement("a");
        a.download = "horizon-velocity.png";
        a.href = renderer.domElement.toDataURL();
        a.click();
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
