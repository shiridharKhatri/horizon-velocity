import { difficulties } from "./config/race.js";
import { regions } from "./config/regions.js";
export const presets = { Low: 0.75, Medium: 1, High: 1, Ultra: 1.25 };
export const defaults = {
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
  // Circuit progression
  difficulty: "Medium",
  region: "alpine",
  races: 0,
  wins: 0,
  bestRace: 0,
  bestLap: 0,
};
export function sanitize(raw = {}) {
  const p = { ...defaults };
  for (const key of Object.keys(p))
    if (typeof raw?.[key] === typeof p[key]) p[key] = raw[key];
  if (!(p.preset in presets)) p.preset = "Medium";
  p.scale = Math.max(0.5, Math.min(1.5, p.scale));
  p.volume = Math.max(0, Math.min(1, p.volume));
  if (!/^#[a-f0-9]{6}$/i.test(p.paint)) p.paint = defaults.paint;
  if (!(p.difficulty in difficulties)) p.difficulty = defaults.difficulty;
  if (!regions.some((r) => r.id === p.region)) p.region = defaults.region;
  for (const key of ["best", "races", "wins", "bestRace", "bestLap"])
    if (!Number.isFinite(p[key]) || p[key] < 0) p[key] = 0;
  p.wins = Math.min(p.wins, p.races);
  return p;
}
export function readSave() {
  try {
    const s = JSON.parse(localStorage.getItem("hv-save"));
    // Version 1 saves used 0.85 as the default render scale, which looked soft.
    if (s?.version === 1 && s.preferences?.scale === 0.85) s.preferences.scale = 1;
    return sanitize(s?.version === 1 || s?.version === 2 ? s.preferences : {});
  } catch {
    return { ...defaults };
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
