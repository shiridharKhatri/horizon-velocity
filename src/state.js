import { regions } from "./config/regions.js";
import { cars } from "./config/cars.js";
import { defaultBindings } from "./engine/input.js";
export const drivingDefaults = {
  drivingMode: "Casual", steeringSensitivity: 1, controllerSensitivity: 1,
  smoothing: 0.5, cameraDistance: 6.8, cameraHeight: 2.1, cameraSensitivity: 1,
  automatic: true, arcadeBoost: true, reducedMotion: false, assistance: true, bindings: {},
};
export const controlRanges = {
  steeringSensitivity: [0.35, 1.5, 0.05], controllerSensitivity: [0.35, 1.5, 0.05],
  smoothing: [0, 1, 0.05], cameraDistance: [4, 10, 0.1], cameraHeight: [1, 3, 0.1],
  cameraSensitivity: [0.5, 2, 0.05], effectsVolume: [0, 1, 0.05], musicVolume: [0, 1, 0.05], boostEffects: [0, 1, 0.05], damageIntensity: [0, 1.5, 0.05],
};
export const presets = { Low: 0.75, Medium: 1, High: 1, Ultra: 1.25 };
export const defaults = {
  ...drivingDefaults,
  effectsVolume: 0.85, musicVolume: 0.45, boostEffects: 0.85, damageIntensity: 1, physicsDebug: false,
  preset: "Medium",
  scale: 1,
  muted: false,
  volume: 0.35,
  debug: false,
  weather: "Clear",
  hour: "Afternoon",
  finish: "gloss",
  adaptive: true,
  paint: "#bbc3c5",
  best: 0,
  bestBoost: 0,
  bestRaceBoost: 0,
  bestLapBoost: 0,
  coins: 0,
  // Circuit progression
  region: "alpine",
  car: cars[0].id,
  races: 0,
  wins: 0,
  bestRace: 0,
  bestLap: 0,
};
export function sanitize(raw = {}) {
  const p = { ...defaults };
  for (const key of Object.keys(p))
    if (typeof raw?.[key] === typeof p[key]) p[key] = raw[key];
  if (!["Casual", "Sport", "Simulation"].includes(p.drivingMode)) p.drivingMode = defaults.drivingMode;
  for (const [key, [min, max]] of Object.entries(controlRanges))
    p[key] = Number.isFinite(p[key]) ? Math.max(min, Math.min(max, p[key])) : defaults[key];
  const overrides = {};
  for (const key of Object.keys(defaultBindings)) {
    const codes = p.bindings?.[key];
    if (Array.isArray(codes) && codes.length && codes.length <= 2 && codes.every(code => typeof code === "string" && /^[A-Za-z0-9]{1,24}$/.test(code)))
      overrides[key] = codes;
  }
  p.bindings = overrides;
  if (!(p.preset in presets)) p.preset = "Medium";
  p.scale = Math.max(0.5, Math.min(1.5, p.scale));
  p.volume = Math.max(0, Math.min(1, p.volume));
  if (!/^#[a-f0-9]{6}$/i.test(p.paint)) p.paint = defaults.paint;
  if (!regions.some((r) => r.id === p.region)) p.region = defaults.region;
  if (!cars.some((c) => c.id === p.car)) p.car = defaults.car;
  for (const key of ["best", "races", "wins", "bestRace", "bestLap", "bestBoost", "bestRaceBoost", "bestLapBoost", "coins"])
    if (!Number.isFinite(p[key]) || p[key] < 0) p[key] = 0;
  p.wins = Math.min(p.wins, p.races);
  return p;
}
/**
 * Starting graphics level for a device with no saved choice: phones, tablets and machines
 * with little memory or few cores start on Low, everything else on Medium. High and Ultra
 * stay opt-in. The in-game governor still lowers quality further if frames run long.
 */
export function devicePreset(nav = globalThis.navigator) {
  if (!nav) return "Medium";
  const touch = (nav.maxTouchPoints || 0) > 1 && /Mobi|Android|iPhone|iPad/i.test(nav.userAgent || "");
  const memory = nav.deviceMemory ?? 8, cores = nav.hardwareConcurrency ?? 8;
  return touch || memory <= 4 || cores <= 4 ? "Low" : "Medium";
}
export function readSave() {
  try {
    const s = JSON.parse(localStorage.getItem("hv-save"));
    // Version 1 saves used 0.85 as the default render scale, which looked soft.
    if (s?.version === 1 && s.preferences?.scale === 0.85) s.preferences.scale = 1;
    const prefs = s?.version === 1 || s?.version === 2 ? s.preferences : {};
    const p = sanitize(prefs);
    if (!prefs?.preset) p.preset = devicePreset();
    return p;
  } catch {
    return { ...defaults, preset: devicePreset() };
  }
}
export function save(p) {
  try {
    localStorage.setItem(
      "hv-save",
      JSON.stringify({ version: 2, preferences: p }),
    );
  } catch {}
}
export function checkpoints(route) {
  return Array.from(
    { length: 12 },
    (_, i) => route[Math.floor((route.length * (i + 1)) / 12) % route.length],
  );
}
export function crossed(p, cp) {
  return Math.hypot(p.x - cp.x, p.z - cp.z) < 13;
}
