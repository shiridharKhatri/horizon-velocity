import RAPIER from "@dimforge/rapier3d-compat";
import * as T from "three/webgpu";
import { createPhysics } from "./physics.js";
import { Input } from "./input.js";
import { makeWorld } from "./world.js";
import { makeGeoWorld } from "./geoworld.js";
import { regionById } from "../config/regions.js";
import { carById, cars } from "../config/cars.js";
import { makeCar, preloadCar } from "./car.js";
import { atmosphere } from "./atmosphere.js";
import { MotorSound } from "./audio.js";
import { advanceBoost, createBoost } from "../gameplay/boost.js";
import { createTrack } from "../gameplay/track.js";
import { advance, buildGates, createRaceState, gridSlot } from "../gameplay/raceTrack.js";
import { circuits } from "../config/circuits.js";
import { createCheckpointMarkers } from "./checkpointMarkers.js";
import { BURST_POWER, DURATION, onPad, touches } from "../gameplay/powerups.js";
import { createPowerupVisuals, makeShieldBubble } from "./powerupVisuals.js";
import { createRaceAudio } from "./raceAudio.js";
import { createRaceDressing } from "./raceDressing.js";
import { createRemoteCars, vehicleFootprint } from "./remoteCars.js";
import { snapshotInterval } from "../online/protocol.js";
import { createPhysicsDebug } from "./physicsDebug.js";
import { createCameraRig, cameraViews } from "./camera.js";
import { createRearView } from "./rearView.js";
import { createRenderPipeline } from "./render.js";
import { createGrass } from "./grass.js";
import { createEffects } from "./effects.js";
import { yieldToBrowser } from "./loading.js";
import { createShowroomFx } from "./showroomFx.js";

const round = (k) => (v) => Math.round(v * k) / k;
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
    effectivePreset = "Medium",
    slowFor = 0,
    nextAdapt = 1.5,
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
    settleSteps = 0,
    carRequest,
    last = 0,
    hudTime = 0,
    online = null,
    unsubscribe,
    poseSeq = 0,
    poseCut = 0,
    lastSent = -Infinity,
    orbit = 0.9,
    zoom = 6,
    map = { orbit: 0, tilt: 0.95, distance: 700 },
    driveZoom = 0,
    clock = 0,
    disposed = false,
    preloading = null,
    pool = new Map(),
    frame_ = null,
    grass = null,
    effects = null,
    inspection = null,
    rearView,
    markers = null,
    powerups = null,
    dressing = null,
    raceAudio = createRaceAudio(),
    exhaustGeometry,
    exhaustMaterial,
    impactCount = 0,
    physicsMs = 0,
    wear = 0;
  const audio = new MotorSound(),
    q = new T.Quaternion(),
    viewSize = new T.Vector2();
  const remotes = createRemoteCars(scene, host, async (root) => {
    // Same warm-up as the garage pool: compile, then draw it twice far below the player.
    const culled = [];
    root.traverse((o) => { if (o.isMesh) { culled.push([o, o.frustumCulled]); o.frustumCulled = false; } });
    root.position.copy(car?.root.position ?? root.position).y -= 60;
    root.visible = true;
    scene.add(root);
    await renderer.compileAsync?.(root, camera, scene).catch(() => {});
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    scene.remove(root);
    root.visible = false;
    for (const [o, f] of culled) o.frustumCulled = f;
  });
  const showroom = createShowroomFx(scene);
  function dispose() {
    disposed = true;
    showroom.dispose();
    cancelAnimationFrame(frame);
    carRequest?.abort();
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
    rearView?.dispose();
    markers?.dispose();
    powerups?.dispose();
    dressing?.dispose();
    raceAudio.dispose();
    exhaustGeometry?.dispose();
    exhaustMaterial?.dispose();
    if (globalThis.__hv?.physics === physics) delete globalThis.__hv;
    world?.dispose();
    car?.dispose();
    for (const c of pool.values()) c.dispose();
    physics?.dispose();
    renderer.domElement.remove();
    renderer.dispose();
  }
  try {
    let vehicle = carById(settings.car);
    let switchingCar = null;
    let desiredCar = vehicle;
    let boost = createBoost(), boostPower = 0;
    const boostAllowed = () => settings.arcadeBoost && settings.drivingMode !== "Simulation" && !online;
    let configured = false;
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
    let footprint = vehicleFootprint(car.root);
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
        // An active race shield turns crashes into a harmless bump: no dents, no wear.
        if (clock < shieldUntil) { audio.impact(Math.min(3, e.severity), volume * 0.5, "plastic"); continue; }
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
      const previous = settings;
      settings = s;
      input?.configure(s);
      physics.setDrivingMode(s.drivingMode);
      physics.setAssistance(s.assistance);
      physics.setAutomatic(s.automatic);
      if (s.physicsDebug && !inspection) inspection = createPhysicsDebug(scene, physics);
      if (!s.physicsDebug && inspection) { inspection.dispose(); inspection = null; }
      if (!configured || previous.preset !== s.preset || previous.scale !== s.scale || previous.adaptive !== s.adaptive) {
        adaptiveScale = 1;
        resize();
      }
      if (!configured || previous.preset !== s.preset) {
        effectivePreset = s.preset;
        slowFor = 0;
        frame_.configure(s.preset);
        grass.setDensity(s.preset);
        world.setShadowRange?.(frame_.shadowRange);
        world.setQuality?.(s.preset);
        world.setReflectionCamera?.(camera);
      }
      configured = true;
      raceAudio.setVolumes(s.muted ? 0 : s.volume * (s.musicVolume ?? 0.45), s.muted ? 0 : s.volume * (s.effectsVolume ?? 0.85));
      const spec = carById(s.car);
      if (spec !== desiredCar) {
        desiredCar = spec;
        carRequest?.abort();
        if (!switchingCar && desiredCar !== vehicle) {
          switchingCar = switchCars().catch((error) => {
            console.warn("Vehicle selection failed", error);
            desiredCar = vehicle;
            if (!disposed) emit("carLoading", { loading: false, error: "Vehicle unavailable. Choose another car or try again." });
          }).finally(() => { switchingCar = null; });
        }
      }
      // A paint change on a car that is already showing blends over (garage effect).
      const shown = configured && previous.paint !== s.paint ? car.paintMaterial?.()?.color : null;
      if (shown) {
        showroom.paint(shown.clone(), s.paint);
        car.paint(shown.clone(), s.finish);
      } else if (!showroom.paintColour()) car.paint(s.paint, s.finish);
      else car.paint(showroom.paintColour(), s.finish);
    }
    // Garage pool: cars built, compiled and uploaded to the GPU ahead of time, so a switch
    // only swaps which one is in the scene. The car switched away from goes back in.
    async function warmCar(spec) {
      if (disposed || spec === vehicle || pool.has(spec.id)) return;
      const inst = await makeCar(spec);
      if (disposed || spec === vehicle || pool.has(spec.id)) { inst.dispose(); return; }
      inst.lights(false); // a new light would make every material recompile
      // Draw it for two frames far under the road (hidden by the ground) so its geometry,
      // textures and shadow pipelines are on the GPU before it is ever shown.
      const culled = [];
      inst.root.traverse((o) => { if (o.isMesh) { culled.push([o, o.frustumCulled]); o.frustumCulled = false; } });
      inst.root.position.copy(car.root.position).y -= 60;
      scene.add(inst.root);
      await renderer.compileAsync?.(inst.root, camera, scene).catch(() => {});
      for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
      scene.remove(inst.root);
      for (const [o, f] of culled) o.frustumCulled = f;
      if (disposed || spec === vehicle || pool.has(spec.id)) inst.dispose();
      else pool.set(spec.id, inst);
    }
    async function switchCars() {
      while (!disposed && desiredCar !== vehicle) {
        const nextSpec = desiredCar;
        let next = pool.get(nextSpec.id);
        if (next) pool.delete(nextSpec.id);
        else {
          emit("carLoading", { loading: true });
          // Let the selection and loading status paint before starting model work.
          await yieldToBrowser();
          if (disposed || nextSpec !== desiredCar) continue;
          const request = carRequest = new AbortController();
          try {
            next = await makeCar(nextSpec, undefined, request.signal);
          } catch (error) {
            if (request.signal.aborted) continue;
            throw error;
          } finally {
            carRequest = null;
          }
          if (disposed || nextSpec !== desiredCar) {
            next.dispose();
            continue;
          }
          // Compile the new car's shaders before it is shown, so the swap does not stall a frame.
          await renderer.compileAsync?.(next.root, camera, scene).catch(() => {});
          if (disposed || nextSpec !== desiredCar) { next.dispose(); continue; }
        }
        scene.remove(car.root);
        if (pool.has(vehicle.id)) car.dispose();
        else { car.repair?.(); car.lights(false); pool.set(vehicle.id, car); }
        car = next;
        footprint = vehicleFootprint(car.root);
        vehicle = nextSpec;
        physics.setWheelLayout?.(nextSpec.handling?.track, nextSpec.handling?.wheelbase);
        scene.add(car.root);
        // The arrival effect is a garage flourish: never on the road or at a race start.
        if (!settings.reducedMotion && (mode === "garage" || mode === "showcase")) showroom.carArrived();
        audio.setProfile(nextSpec.sound);
        car.paint(settings.paint, settings.finish);
        car.lights(lit);
      }
      if (!disposed) emit("carLoading", { loading: false });
    }
    observer = new ResizeObserver(resize);
    observer.observe(host);
    function action(key) {
      if (mode === "drive" && key === "camera") {
        view = (view + 1) % cameraViews.length;
        rig.cut();
      }
      else if (mode === "drive" && key === "reset" && racing && course) {
        // In a race, R puts the car back at the last gate it passed, facing the route.
        if (racing.held) return;
        const r = racing.state.racers.me, last = course.gates[(r.next + course.gates.length - 1) % course.gates.length];
        const s = r.next === 0 && r.lap === 0 ? course.track.length - 12 : last.s + 2;
        const at = course.track.sample(s % course.track.length);
        physics.reset({ position: { x: at.x, y: at.y + .8, z: at.z }, yaw: at.yaw });
        poseCut++;
        car.repair(); wear = 0; input.clear(); acc = 0; rig.cut();
      }
      else if (mode === "drive" && key === "reset") {
        const { position, quaternion: q } = physics.pose(1);
        const heading = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
        const candidate = world.nearestRoad?.(position, heading);
        if (!candidate && world.nearestRoad) return;
        physics.reset(candidate);
        poseCut++;
        car.repair();
        wear = 0;
        input.clear();
        acc = 0;
        rig.cut();
      } else if (mode === "drive" && key === "item") {
        if (online && racing?.phase === "running" && racing.powerUps) online.client.command({ type: "use", run: online.run });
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
    const track = world.route.length ? createTrack(world.route) : null;
    // Online race on this map's circuit: gates (same as the server's), local progress for
    // the next-gate markers, and a hold on the car until the synchronized GO.
    const circuit = circuits[region.id];
    const course = circuit && world.route.length ? buildGates(world.route, circuit.gates, circuit.halfWidth) : null;
    // Road half-width at a gate (geo regions): step out until the surface is no longer paved.
    const roadEdge = world.surfaceAt ? (gate) => {
      for (let d = 1; d <= 9; d += 0.5) {
        const x = gate.x + gate.tz * d, z = gate.z - gate.tx * d;
        const surface = world.surfaceAt(x, z);
        if (surface !== "asphalt" && surface !== "concrete") return d;
      }
      return 6.4;
    } : null;
    markers = course ? createCheckpointMarkers(scene, course.track, course.gates, world.heightAt, roadEdge) : null;
    let racing = null; // { run, state, held, phase, intro, goAt, beat, powerUps, available }
    powerups = course ? createPowerupVisuals(scene, course.track, world.heightAt, circuit.pickupLanes) : null;
    dressing = course ? createRaceDressing(scene, course.track, course.gates.at(-1), world.heightAt, roadEdge) : null;
    // Active effects on our car (seconds on the game clock).
    const burst = { until: 0, power: 0 }, padReady = [0, 0, 0];
    let shieldUntil = 0, lastRacePos = null, unsubscribeEvents = null;
    const shield = makeShieldBubble(vehicleFootprint(car.root));
    car.root.add(shield);
    function startBurst(kind) {
      burst.until = clock + DURATION[kind];
      burst.power = BURST_POWER[kind];
      boost.output = 1;
    }
    function raceEvent(e) {
      if (!online) return;
      if (e.type === "item") raceAudio.pickup();
      else if (e.type === "coins") raceAudio.coin();
      else if (e.type === "effect" && e.self) {
        raceAudio.item(e.item);
        if (e.item === "nitro") startBurst("nitro");
        else if (e.item === "shield") shieldUntil = clock + e.ms / 1000;
        else if (e.item === "repair") { car.repair(); wear = 0; physics.setDamage(0); }
      } else if (e.type === "effect") remotes.effect?.(e.id, e.item, e.ms);
    }
    const holdStill = { throttle: 0, brake: 0, steer: 0, handbrake: true };
    exhaustGeometry = new T.ConeGeometry(.09, .42, 8).rotateX(-Math.PI / 2);
    exhaustMaterial = new T.MeshBasicMaterial({ color: 0xb2ddff, transparent: true, depthWrite: false, opacity: 0 });
    const exhaust = new T.Group();
    const jets = [new T.Mesh(exhaustGeometry, exhaustMaterial), new T.Mesh(exhaustGeometry, exhaustMaterial)];
    exhaust.name = "Nitrous exhaust";
    exhaust.add(...jets);
    exhaust.visible = false;
    scene.add(exhaust);
    // 3D map: a gold arrow over the car, sized to stay readable from any height.
    const mapArrow = new T.Mesh(
      new T.ConeGeometry(1, 2.6, 3).rotateX(Math.PI / 2),
      new T.MeshBasicMaterial({ color: 0xffc959, depthTest: false, transparent: true }),
    );
    mapArrow.renderOrder = 10;
    mapArrow.visible = false;
    scene.add(mapArrow);
    rearView = createRearView(renderer, scene, world);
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
        const control = input.sample(dt || 1 / 60);
        const enabled = boostAllowed();
        if (mode !== "drive") boostPower = 0;
        if (mode === "drive") {
          acc += dt;
          while (acc >= 1 / 60) {
            const startStep = inspection ? performance.now() : 0;
            const held = racing?.held;
            boostPower = held ? 0 : advanceBoost(boost, 1 / 60, enabled, control.boost,
              control.throttle > .35 && control.brake < .08 && !control.handbrake, vehicle.boost);
            // Race item / boost pad burst: strong push whatever the nitrous tank holds.
            if (!held && clock < burst.until) { boostPower = Math.max(boostPower, burst.power); boost.output = Math.max(boost.output, .85); }
            control.nitrous = boostPower;
            physics.step(1 / 60, held ? holdStill : control, grip);
            if (racing && racing.phase === "running") {
              const here = physics.pose(1).position;
              racing.time += 1 / 60;
              for (const e of advance(racing.state, "me", { x: here.x, z: here.z }, racing.time, poseCut)) {
                if (e.type === "lap") raceAudio.lap(e.lap === racing.state.laps - 1);
                else if (e.type === "finish") raceAudio.finish();
              }
              markers?.show(racing.state.racers.me.next);
              if (racing.powerUps && powerups && lastRacePos?.cut === poseCut) {
                // Instant feedback only: the server decides who really got a box.
                powerups.spots.forEach((spot, i) => {
                  if (racing.available?.[i] !== false && touches(spot, lastRacePos, here)) powerups.take(i, clock * 1000);
                });
                powerups.pads.forEach((pad, i) => {
                  if (clock >= padReady[i] && onPad(pad, here)) { padReady[i] = clock + 2; startBurst("pad"); raceAudio.pad(); }
                });
              }
              lastRacePos = { x: here.x, z: here.z, cut: poseCut };
            }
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
          }
        }
        if (settleSteps && (mode === "showcase" || mode === "garage")) {
          const batch = Math.min(3, settleSteps);
          for (let i = 0; i < batch; i++) physics.step(1 / 60, {}, 1);
          settleSteps -= batch;
        }
        const pose = physics.pose(mode === "drive" ? acc * 60 : 1),
          p = pose.position;
        car.root.position.copy(p);
        car.root.quaternion.copy(pose.quaternion);
        car.update(
          pose,
          control.brake > 0.08,
          control.steer,
          mode === "drive" ? dt : 0,
        );
        showroom.update(dt || 1 / 60, car.root, car.paintMaterial?.(), world.heightAt);
        if (showroom.paintColour()) car.paint(showroom.paintColour(), settings.finish);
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
            // Rounded: centimetres and 1e-4 rotation are below what anyone can see, and the
            // message is far smaller (it goes out 20 times a second to 4 drivers).
            seq: poseSeq++, cut: poseCut, position: p.toArray().map(round(100)), rotation: pose.quaternion.toArray().map(round(1e4)),
            wheels: pose.wheels.map((w) => [w.y, w.rotation, w.steering].map(round(1e3))),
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
        const bursting = clock < burst.until && mode === "drive";
        if (shield.parent !== car.root) car.root.add(shield); // follows a car switch
        shield.visible = mode === "drive" && clock < shieldUntil;
        if (shield.visible) shield.material.opacity = 0.12 + 0.06 * Math.sin(clock * 9);
        powerups?.update(clock);
        if (racing) {
          // Countdown beats and GO, from the synchronized deadline.
          if (racing.goAt != null) {
            const left = Math.ceil((racing.goAt - performance.now()) / 1000);
            if (left !== racing.beat && left >= 0 && left <= 3) { racing.beat = left; left > 0 ? raceAudio.tick() : raceAudio.go(); }
          }
          // Grid intro: a slow orbit around the car until the last three seconds before GO.
          const intro = racing.phase === "grid" && (racing.goAt == null || racing.goAt - performance.now() > 3000);
          if (racing.intro && !intro) rig.cut();
          racing.intro = intro;
          if (intro) orbit += (dt || 0) * 0.45;
        }
        const intro = mode === "drive" && racing?.intro;
        rig.update(dt || 1 / 60, pose, {
          mode: mode === "showcase" || intro ? "garage" : mode,
          view,
          cockpit: car.cockpitEye,
          orbit: mode === "map" ? map.orbit : orbit,
          zoom: mode === "showcase" ? 8.6 : intro ? 9.5 : mode === "map" ? map.distance : zoom,
          tilt: map.tilt,
          groundAt: world.heightAt,
          clip: cameraClip,
          cameraDistance: Math.max(3.5, Math.min(12, settings.cameraDistance + driveZoom)),
          cameraHeight: settings.cameraHeight,
          cameraSensitivity: settings.cameraSensitivity,
          reducedMotion: settings.reducedMotion,
          boostEffect: (enabled || bursting) && mode === "drive" ? boost.output * settings.boostEffects : 0,
        });
        if (online) remotes.render(now, camera, pose, footprint, mode === "drive");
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
          nextAdapt = clock + 1.5;
          const next = Math.min(
            1,
            Math.max(
              0.6,
              adaptiveScale + (frameMs > 25 ? -0.1 : frameMs > 20 ? -0.05 : frameMs < 17.5 ? 0.025 : 0),
            ),
          );
          if (next !== adaptiveScale) {
            adaptiveScale = next;
            resize();
          }
          // Resolution is at its floor and frames still run long: step the graphics down a
          // level for this session (shadows, grass, reflections), at most once every 6 s.
          slowFor = adaptiveScale <= 0.6 && frameMs > 22 ? slowFor + 1.5 : 0;
          const order = ["Low", "Medium", "High", "Ultra"], level = order.indexOf(effectivePreset);
          if (slowFor >= 6 && level > 0) {
            effectivePreset = order[level - 1];
            slowFor = 0;
            adaptiveScale = 0.8;
            frame_.configure(effectivePreset);
            grass.setDensity(effectivePreset);
            world.setShadowRange?.(frame_.shadowRange);
            world.setQuality?.(effectivePreset);
            resize();
            console.info("Graphics lowered to", effectivePreset, "to keep the frame rate up");
          }
        }
        const exhaustLevel = (enabled || bursting) && mode === "drive" && !settings.reducedMotion ? boost.output * settings.boostEffects : 0;
        exhaust.visible = exhaustLevel > .07;
        if (exhaust.visible) {
          exhaust.position.copy(p);
          exhaust.quaternion.copy(pose.quaternion);
          exhaustMaterial.opacity = exhaustLevel * .72;
          jets.forEach((jet, index) => {
            const x = vehicle.boost.outlets[index];
            jet.visible = x !== undefined;
            if (jet.visible) {
              jet.position.set(x, -.28, -vehicle.length / 2 - .16);
              jet.scale.z = .55 + exhaustLevel * .45 + .08 * Math.sin(clock * 21 + index);
            }
          });
        }
        audio.update(
          pose.rpm,
          mode === "drive" && !settings.muted ? settings.volume : 0,
          control.throttle,
          boostPower > 0 ? boost.output * settings.effectsVolume : 0,
        );
        audio.scrape(
          mode === "drive" ? pose.scrape : null,
          settings.muted ? 0 : settings.volume * (settings.effectsVolume ?? 1),
        );
        const cockpitMirrors = mode === "drive" && view === 3 && car.mirrorSurfaces.length > 0 &&
          1 - 2 * (q.x * q.x + q.z * q.z) >= .45;
        rearView.update(now, car, cockpitMirrors, effectivePreset === "Low", vehicle.length);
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
            redline: vehicle.handling?.redline || 9000,
            // Minimap: other drivers and, in a race, the circuit and the next gate.
            others: online ? remotes.positions() : null,
            gate: racing && course && racing.phase !== "results" ? (({ x, z }) => ({ x, z }))(course.gates[racing.state.racers.me.next]) : null,
            racing: Boolean(racing),
            x: p.x,
            z: p.z,
            heading: Math.atan2(
              2 * (q.w * q.y + q.x * q.z),
              1 - 2 * (q.x * q.x + q.y * q.y),
            ),
            damage: wear,
            boost: enabled ? {
              charge: boost.charge,
              active: boostPower > 0,
              pressure: Math.max(boost.output, Math.min(1, vehicle.sound.turbo) *
                Math.min(1, pose.rpm / 4200) * control.throttle),
            } : null,
            fps: Math.round(1000 / (frameMs || 17)),
            ms: frameMs,
            calls: renderer.info.render.drawCalls,
            tris: renderer.info.render.triangles,
            chunks: world.activeChunks,
            bodies: physics.world.bodies.len(),
            backend: renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2",
            resolution:
              renderer.domElement.width + " × " + renderer.domElement.height,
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
          // Keep built remote cars between runs (rematches) and while in the lobby; only
          // leaving online play drops them.
          if (room) remotes.reset(); else remotes.dispose();
          online = run === null ? null : { client, run };
          if (online) unsubscribe = client.subscribe(remotes.receive);
          racing = null;
          markers?.show(-1);
          powerups?.show(false);
          dressing?.show(false);
          raceAudio.music(false);
          unsubscribeEvents?.();
          unsubscribeEvents = online ? client.onEvent(raceEvent) : null;
          burst.until = 0; shieldUntil = 0; lastRacePos = null;
          // The track is loaded and the car is on its grid slot: tell the server.
          if (online) client.command({ type: "loaded", run });
        }
        // Build every other driver's car straight away (during the grid intro), not when it
        // first comes into view mid-race.
        if (online) remotes.prepare(room.players, self);
      },
      /**
       * In the lobby: download and parse the other drivers' car models now. The parsed models
       * are cached for the whole page, so a race on another map (a new engine) reuses them.
       */
      async prepareRemotes(players, self) {
        for (const p of players) {
          if (p.id === self || disposed) continue;
          await preloadCar(carById(p.car));
          await yieldToBrowser();
        }
      },
      /** Server race state (src/online/client.js) for this session; drives hold, markers, reset. */
      race(view, self) {
        if (!online || !course || !view || view.run !== online.run) {
          if (racing) { racing = null; markers?.show(-1); powerups?.show(false); dressing?.show(false); raceAudio.music(false); }
          return;
        }
        if (!racing || racing.run !== view.run) {
          racing = { run: view.run, time: 0, phase: view.phase, held: true,
            state: createRaceState({ gates: course.gates, laps: view.laps, ids: ["me"] }) };
          markers?.show(0);
        }
        racing.phase = view.phase;
        racing.held = view.phase === "grid";

        racing.goAt = view.goAt;
        racing.powerUps = view.powerUps !== false;
        racing.available = view.pickups;
        powerups?.show(racing.powerUps && view.phase !== "results");
        dressing?.show(true);
        powerups?.setAvailable(view.pickups, clock * 1000);
        raceAudio.music(view.phase !== "results");
        // Server progress wins when it differs (the local copy only gives instant feedback).
        const mine = view.standings?.find((r) => r.id === self), me = racing.state.racers.me;
        if (mine && (mine.lap > me.lap || (mine.lap === me.lap && mine.next > me.next))) { me.lap = mine.lap; me.next = mine.next; }
        if (view.phase === "results") markers?.show(-1);
        else markers?.show(me.next);
      },
      action,
      mode(v) {
        if (v === "showcase" && mode !== "showcase") {
          // Park at the start line for the menu backdrop.
          home();
          settleSteps = 60;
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
        // In the garage, load every car in the background so switching is instant.
        if (v === "garage" && !preloading) {
          preloading = (async () => {
            for (const c of cars) { if (disposed) return; await preloadCar(c); await yieldToBrowser(); }
            for (const c of cars) { if (disposed) return; await warmCar(c).catch((e) => console.warn("Garage preload failed", c.id, e)); await yieldToBrowser(); }
          })();
        }
        world.setMapView?.(v === "map");
        if (v === "drive") { audio.start(); raceAudio.resume(); }
        if (v === "paused") { audio.update(0, 0); audio.scrape(null, 0); }
      },
      async start(slot) {
        settleSteps = 0;
        boost = createBoost();
        boostPower = 0;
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
        if (slot != null && course) {
          // Race grid: two staggered columns behind the start line.
          const p = gridSlot(course.track, slot);
          physics.reset({ position: { x: p.x, y: p.y + .8, z: p.z }, yaw: p.yaw });
        } else if (slot > 0 && track) {
          const p = track.sample(slot * 8);
          physics.reset({ position: { x: p.x, y: p.y + .8, z: p.z }, yaw: p.yaw });
        } else if (slot > 0 && world.spawn && world.nearestRoad) {
          const { position, yaw } = world.spawn;
          // A newly loaded world needs one step before Rapier can query its colliders.
          physics.step(1 / 60, holdStill, grip);
          // Nearby targets can snap to the same point at the end of a road segment.
          const occupied = [position];
          let at;
          for (let index = 1; index <= slot; index++) {
            at = world.nearestRoad({
              x: position.x + Math.sin(yaw) * index * 8,
              z: position.z + Math.cos(yaw) * index * 8,
            }, yaw, (x, z) => occupied.every((other) => Math.hypot(x - other.x, z - other.z) >= 6));
            if (at) occupied.push(at.position);
          }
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
