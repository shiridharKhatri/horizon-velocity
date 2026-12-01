import { defaultBindings } from "./engine/input.js";
import { DrivingSettings, RangeSetting, keyLabel } from "./DrivingSettings.jsx";
import React, { memo, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Volume2,
  VolumeX,
  ChevronRight,
  ChevronLeft,
  X,
  Pause,
  Camera,
} from "lucide-react";
import { defaults, presets, readSave, save } from "./state";
import { handling } from "./config/handling";
import { regions, regionById } from "./config/regions";
import { cars, carById } from "./config/cars";
import { createOnlineClient } from "./online/client.js";
import { OnlineMenu } from "./online/OnlineMenu.jsx";
import { RaceHud } from "./online/RaceHud.jsx";
import "./style.css";

const invite = /^\/join\/([^/]+)\/?$/.exec(location.pathname)?.[1]?.toUpperCase() ?? "";

// Main menu entries: [id, label, detail].
const menu = [
  ["drive", "Free Roam", "Alpine Frontier · open roads"],
  ["online", "Online", "Quick Race or a private lobby · up to 5 drivers"],
  ["garage", "Garage", "Paint, finish and car details"],
  ["settings", "Settings", "Graphics, audio and controls"],
  ["credits", "Credits", "Assets and licences"],
];
// Spec-sheet figures derived from the handling configuration (fictional tune).
const peakPower = Math.round(
  Math.max(...handling.torqueCurve.map(([rpm, nm]) => (nm * rpm * Math.PI) / 30000)),
);
const specs = [
  ["Power", `${peakPower} kW`],
  ["Torque", `${Math.max(...handling.torqueCurve.map((p) => p[1]))} N·m`],
  ["Mass", `${handling.massKg.toLocaleString("en")} kg`],
  ["Layout", `${handling.drivetrain} · ${handling.gearRatios.length}-speed`],
];

function FrontEnd({ onSelect, prefs, car, ready, onMute, onFullscreen }) {
  const [focus, setFocus] = useState(0);
  const items = useRef([]);
  useEffect(() => {
    items.current[0]?.focus();
  }, []);
  function move(e) {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (focus + step + menu.length) % menu.length;
    setFocus(next);
    items.current[next]?.focus();
  }
  return (
    <div className="front">
      <div className="frontTop">
        <Brand />
        <div className="driver">
          <span>Driver</span>
          <strong>Local profile</strong>
          {prefs.coins > 0 && <small>{prefs.coins} race coins</small>}
        </div>
      </div>
      <nav className="mainMenu" aria-label="Main menu" onKeyDown={move}>
        {menu.map(([id, label, detail], i) => (
          <button
            key={id}
            ref={(el) => (items.current[i] = el)}
            aria-label={label}
            className={i === focus ? "on" : ""}
            onFocus={() => setFocus(i)}
            onMouseEnter={() => setFocus(i)}
            onClick={() => onSelect(id)}
          >
            <span className="label">{label}</span>
            <span className="detail">{detail}</span>
          </button>
        ))}
      </nav>
      <aside className="carSheet">
        <small>Your car</small>
        <h3>{ready ? car : "Loading…"}</h3>
        <dl>
          {specs.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </aside>
      <footer className="prompts">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> Navigate
        </span>
        <span>
          <kbd>Enter</kbd> Select
        </span>
        <button onClick={onFullscreen}>
          <kbd>F</kbd> Fullscreen
        </button>
        <button onClick={onMute} aria-label="Toggle sound">
          {prefs.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          {prefs.muted ? "Sound off" : "Sound on"}
        </button>
      </footer>
    </div>
  );
}
function Atmosphere({ prefs, change }) {
  return [
    [
      "weather",
      "Weather",
      ["Clear", "Partly cloudy", "Overcast", "Fog", "Light rain", "Heavy rain"],
    ],
    [
      "hour",
      "Time of day",
      ["Sunrise", "Morning", "Afternoon", "Golden hour", "Sunset", "Night"],
    ],
  ].map(([key, title, options]) => (
    <label key={key}>
      {title}
      <select
        value={prefs[key]}
        onChange={(e) => change({ [key]: e.target.value })}
      >
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  ));
}
function Brand() {
  return (
    <div className="brand">
      <i>
        <b />
        <b />
        <b />
      </i>
      <span>
        HORIZON <strong>VELOCITY</strong>
      </span>
    </div>
  );
}
/**
 * Tachometer: a 240° rev dial with a redline band, a needle, digital speed and a gear badge
 * that lights up at the shift point. Drawn in SVG; tilted slightly in CSS for depth.
 */
const DIAL = { cx: 110, cy: 110, from: -125, sweep: 250 };
const polar = (r, deg) => {
  const a = (deg * Math.PI) / 180;
  return [DIAL.cx + r * Math.sin(a), DIAL.cy - r * Math.cos(a)];
};
const arc = (r, a0, a1) => {
  const [x0, y0] = polar(r, a0), [x1, y1] = polar(r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};
function Tachometer({ hud }) {
  const redline = hud.redline || 9000;
  const top = Math.ceil((redline + 500) / 1000) * 1000;
  const rpm = Math.max(0, Math.min(top, hud.rpm || 0));
  const angle = (v) => DIAL.from + (v / top) * DIAL.sweep;
  const shift = rpm > redline * 0.92;
  const gear = hud.gear ?? 1;
  const ticks = [];
  for (let v = 0; v <= top; v += 500) {
    const major = v % 1000 === 0, a = angle(v), red = v >= redline;
    const [x0, y0] = polar(major ? 78 : 83, a), [x1, y1] = polar(90, a);
    ticks.push(<line key={v} x1={x0} y1={y0} x2={x1} y2={y1} className={(major ? "major" : "minor") + (red ? " red" : "")} />);
    if (major) {
      const [tx, ty] = polar(66, a);
      ticks.push(<text key={"n" + v} x={tx} y={ty + 4} className={red ? "red" : ""}>{v / 1000}</text>);
    }
  }
  return (
    <div className={"tacho" + (shift ? " shift" : "")}>
      <svg viewBox="0 0 220 220" aria-hidden="true">
        <defs>
          <linearGradient id="tachoBezel" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f4f6f6" />
            <stop offset="0.45" stopColor="#7d8487" />
            <stop offset="0.55" stopColor="#3a4043" />
            <stop offset="1" stopColor="#a4abad" />
          </linearGradient>
          <radialGradient id="tachoFace" cx="0.5" cy="0.38" r="0.7">
            <stop offset="0" stopColor="#2a3236" stopOpacity="0.92" />
            <stop offset="0.7" stopColor="#11171a" stopOpacity="0.94" />
            <stop offset="1" stopColor="#05080a" stopOpacity="0.96" />
          </radialGradient>
          <linearGradient id="tachoSweep" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#6fe0c3" />
            <stop offset="0.6" stopColor="#ffd06a" />
            <stop offset="1" stopColor="#ff5a3c" />
          </linearGradient>
          <radialGradient id="tachoHub" cx="0.35" cy="0.3" r="0.8">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset="0.5" stopColor="#9aa2a5" />
            <stop offset="1" stopColor="#2b3134" />
          </radialGradient>
          <filter id="tachoGlow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.4" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <circle cx="110" cy="110" r="106" fill="url(#tachoBezel)" />
        <circle cx="110" cy="110" r="100" fill="url(#tachoFace)" />
        <circle cx="110" cy="110" r="100" className="rim" />
        <path d={arc(90, angle(0), angle(top))} className="track" />
        <path d={arc(90, angle(redline), angle(top))} className="redband" />
        <path d={arc(90, angle(0), angle(top))} className="sweep" pathLength="1" strokeDasharray={`${rpm / top} 1`} />
        <g className="ticks">{ticks}</g>
        <g className="needle" style={{ transform: `rotate(${angle(rpm)}deg)` }}>
          <path d="M108 112 L110 26 L112 112 Z" />
        </g>
        <circle cx="110" cy="110" r="9" fill="url(#tachoHub)" />
        <ellipse cx="96" cy="58" rx="62" ry="30" className="gloss" />
      </svg>
      <div className="readout">
        <strong data-testid="speed" data-camera={hud.view ?? 0}>{Math.round(hud.speed || 0)}</strong>
        <span>KM/H</span>
      </div>
      <div className="gearBadge" aria-label={"Gear " + gear}>{gear}</div>
      {hud.damage > 0.02 && <small className="damage">DAMAGE {Math.round(hud.damage * 100)}%</small>}
    </div>
  );
}
/** Garage: a floating title over the car and a glass dock of controls along the bottom. */
const PAINTS = [
  ["Silver", "#bbc3c5"], ["Bianco", "#e9eae6"], ["Nero", "#141618"], ["Rosso", "#b3121b"],
  ["Arancio", "#e2641c"], ["Giallo", "#f2b705"], ["Verde", "#1f6b45"], ["Blu", "#1f4fd1"], ["Viola", "#5b2bb5"],
];
function GarageDock({ prefs, change, carLoading, onDrive, onClose }) {
  const index = Math.max(0, cars.findIndex((c) => c.id === prefs.car));
  const car = cars[index];
  const spec = { ...handling, ...car.handling };
  const step = (d) => change({ car: cars[(index + d + cars.length) % cars.length].id });
  const paint = (prefs.paint || "").toLowerCase();
  const custom = !PAINTS.some(([, hex]) => hex === paint);
  return (
    <div className="garage">
      <header className="garageTitle">
        <small>GARAGE</small>
        <h2 key={car.id} className="swapIn">{car.name}</h2>
        <p key={car.id + "s"} className="swapIn">
          {Math.max(...spec.torqueCurve.map((q) => q[1]))} N·m · {spec.massKg.toLocaleString("en")} kg · {spec.drivetrain} · {spec.gearRatios.length}-speed
        </p>
        {(carLoading.loading || carLoading.error) && (
          <p role="status" className={carLoading.error ? "" : "shimmer"}>{carLoading.error || "Loading vehicle…"}</p>
        )}
      </header>
      <button className="garageClose" aria-label="Close garage" onClick={onClose}>
        <X size={20} />
      </button>
      <p className="garageHint">Drag to orbit · Scroll to zoom</p>
      <nav className="dock" aria-label="Garage controls">
        <div
          className="dockGroup carPick"
          role="group"
          aria-label="Vehicle"
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); step(e.key === "ArrowRight" ? 1 : -1); }
          }}
        >
          <button className="carStep" aria-label="Previous car" onClick={() => step(-1)}><ChevronLeft size={20} /></button>
          <span key={car.id} className="carName swapIn" aria-live="polite">{car.name}</span>
          <button className="carStep" aria-label="Next car" onClick={() => step(1)}><ChevronRight size={20} /></button>
        </div>
        <div className="dockGroup swatches" role="group" aria-label="Body paint">
          {PAINTS.map(([name, hex]) => (
            <button key={hex} className="swatch" style={{ "--c": hex }} aria-label={name} aria-pressed={paint === hex} title={name} onClick={() => change({ paint: hex })} />
          ))}
          <label className={"swatch custom" + (custom ? " on" : "")} title="Custom colour" style={custom ? { "--c": prefs.paint } : undefined}>
            <input type="color" aria-label="Custom paint" value={prefs.paint} onChange={(e) => change({ paint: e.target.value })} />
          </label>
        </div>
        <div className="dockGroup seg" role="group" aria-label="Finish">
          {["gloss", "matte"].map((f) => (
            <button key={f} aria-pressed={prefs.finish === f} onClick={() => change({ finish: f })}>{f === "gloss" ? "Gloss" : "Matte"}</button>
          ))}
        </div>
        <button className="launch" onClick={onDrive}>Drive <ArrowRight /></button>
      </nav>
    </div>
  );
}
const mapLine = (pts) =>
  "M" + pts.reduce((s, v, i) => s + (i % 2 ? "," : i ? " L" : "") + v, "");
/**
 * The map's static layers (lakes, roads, race route). Built once per map and size: the HUD
 * re-renders the map several times a second, and rebuilding thousands of road paths each
 * time cost more than the rest of the HUD together.
 */
const MapLayers = memo(function MapLayers({ roads, lakes, large, route, racing }) {
  return (
    <>
      {lakes?.map((l, i) => (
        <path key={i} d={l.rings.map((r) => mapLine(r) + " Z").join(" ")} fill="#36586a" fillRule="evenodd" />
      ))}
      {roads.map((r, i) => (
        <path
          key={i}
          d={mapLine(r.pts)}
          fill="none"
          stroke={["primary", "secondary", "tertiary"].includes(r.kind) ? "#f1e7c8" : "#a9ada3"}
          strokeWidth={(large ? 1.6 : 1) * (["primary", "secondary"].includes(r.kind) ? 9 : 5)}
          strokeLinecap="round"
        />
      ))}
      {racing && route?.length > 0 && (
        <path d={"M" + route.map((p) => p.x + "," + p.z).join(" L")} fill="none" stroke="#f0b648" strokeWidth="7" strokeOpacity="0.85" strokeLinejoin="round" />
      )}
    </>
  );
});
/** North-up road network for real regions; the minimap follows the player. */
function GeoMap({ roads, lakes, hud, large, route }) {
  if (!roads?.length) return null;
  const x = hud.x || 0,
    z = hud.z || 0;
  const box = large ? [-1600, -1600, 3200, 3200] : [x - 380, z - 380, 760, 760];
  // Heading-up: the map turns around the car so the arrow always points forward.
  const heading = 180 - ((hud.heading || 0) * 180) / Math.PI;
  return (
    <svg
      className={large ? "atlas" : "minimap"}
      viewBox={box.join(" ")}
      aria-label="Road map"
    >
      <g transform={large ? undefined : `rotate(${-heading} ${x} ${z})`}>
      <MapLayers roads={roads} lakes={lakes} large={large} route={route} racing={!!hud.racing} />
      {hud.gate && <circle cx={hud.gate.x} cy={hud.gate.z} r="16" fill="none" stroke="#ffd27a" strokeWidth="6" />}
      {hud.others?.map((o, i) => <circle key={i} cx={o.x} cy={o.z} r="11" fill="#7fd6ff" stroke="#10171b" strokeWidth="4" />)}
      </g>
      <path
        transform={`translate(${x} ${z}) rotate(${large ? heading : 0}) scale(${large ? 2.4 : 1.9})`}
        d="M0 -18L13 14L0 8L-13 14Z"
        fill="#ffc959"
        stroke="#272c27"
        strokeWidth="3"
      />
    </svg>
  );
}
/** The circuit as a road ribbon (dark verge under a pale carriageway), built once per route. */
const RouteRibbon = memo(function RouteRibbon({ route, large }) {
  const d = "M" + route.map((p) => p.x.toFixed(1) + "," + (-p.z).toFixed(1)).join(" L") + " Z";
  return (
    <>
      <path d={d} fill="none" stroke="#0d1412" strokeOpacity="0.7" strokeWidth={large ? 14 : 30} strokeLinejoin="round" strokeLinecap="round" />
      <path d={d} fill="none" stroke="#e8e6d8" strokeWidth={large ? 7 : 16} strokeLinejoin="round" strokeLinecap="round" />
    </>
  );
});
/**
 * Fictional maps (Alpine): the minimap follows the car and turns with it (heading-up), like
 * the real-region map, showing 600 m around the car; the large map shows the whole circuit.
 */
function RoadMap({ route, hud, large }) {
  if (!route?.length) return null;
  const px = hud.x || 0, py = -(hud.z || 0), deg = ((hud.heading || 0) * 180) / Math.PI;
  let box;
  if (large) {
    const xs = route.map((p) => p.x), zs = route.map((p) => -p.z);
    const x = Math.min(...xs) - 35, y = Math.min(...zs) - 35;
    box = [x, y, Math.max(...xs) - x + 35, Math.max(...zs) - y + 35];
  } else box = [px - 300, py - 300, 600, 600];
  return (
    <svg className={large ? "atlas" : "minimap"} viewBox={box.join(" ")} aria-label="Map of Alpine Frontier">
      <g transform={large ? undefined : `rotate(${-deg} ${px} ${py})`}>
        <RouteRibbon route={route} large={large} />
        {hud.gate && <circle cx={hud.gate.x} cy={-hud.gate.z} r="16" fill="none" stroke="#ffd27a" strokeWidth="6" />}
        {hud.others?.map((o, i) => <circle key={i} cx={o.x} cy={-o.z} r="11" fill="#7fd6ff" stroke="#10171b" strokeWidth="4" />)}
      </g>
      <path
        transform={`translate(${px} ${py}) rotate(${large ? deg : 0}) scale(${large ? 2.4 : 1.6})`}
        d="M0 -18L13 14L0 8L-13 14Z"
        fill="#ffc959"
        stroke="#272c27"
        strokeWidth="3"
      />
    </svg>
  );
}
function App() {
  const [screen, S] = useState(invite ? "online" : "menu"),
    [prefs, P] = useState(readSave),
    [hud, H] = useState({}),
    [error, E] = useState(""),
    [ready, B] = useState(false),
    [back, K] = useState("menu"),
    [controls, J] = useState(false),
    [network, setNetwork] = useState({}),
    [preview, setPreview] = useState(null),
    [carLoading, setCarLoading] = useState({}),
    [inviteCode, setInviteCode] = useState(invite);
  const net = useRef(null), session = useRef(null), navigation = useRef(0);
  if (!net.current) net.current = createOnlineClient(setNetwork);
  const client = net.current;
  const { room, id, status } = network;
  const self = room?.players.find((p) => p.id === id);
  const boostKey = keyLabel((prefs.bindings.boost ?? defaultBindings.boost)[0]);
  const host = useRef(),
    game = useRef(),
    pending = useRef(),
    latest = useRef({}),
    drag = useRef(null),
    lockOut = useRef(0),
    alive = useRef(true),
    freeCursor = useRef(false),
    rewarded = useRef("");
  latest.current = { screen, prefs, back };
  const change = (o) => P((s) => ({ ...s, ...o }));
  function lockCursor() {
    if (freeCursor.current) return; // race results: the cursor is for their buttons
    try {
      Promise.resolve(host.current?.requestPointerLock?.()).catch(() => {});
    } catch {}
  }
  function unlockCursor() {
    try {
      if (document.pointerLockElement) document.exitPointerLock?.();
    } catch {}
  }
  function go(s) {
    drag.current = null;
    latest.current = { ...latest.current, screen: s };
    if (s === "drive") {
      document.activeElement?.blur?.();
      lockCursor();
    } else {
      unlockCursor();
    }
    S(s);
    game.current?.mode(
      s === "drive"
        ? "drive"
        : s === "garage"
          ? "garage"
          : s === "photo"
            ? "photo"
            : s === "map"
              ? "map"
              : (s === "menu" || (s === "online" && !session.current))
              ? "showcase"
              : ["loading", "regions", "credits", "error"].includes(s) ||
                (s === "settings" && latest.current.back !== "pause") ? "menu" : "paused",
    );
  }
  function close() {
    go(
      ["pause", "map", "photo"].includes(latest.current.screen)
        ? "drive"
        : latest.current.back,
    );
  }
  function handle(type, data) {
    if (!alive.current) return;
    const s = latest.current.screen;
    if (type === "hud") {
      if (["drive", "map", "pause", "photo"].includes(s)) H(data);
    } else if (type === "carLoading") {
      setCarLoading(data);
    } else if (type === "error") {
      E(data);
      go("error");
    } else if (type === "action") {
      if (data === "fullscreen") full();
      if (data === "pause") {
        if (s === "drive") go("pause");
        else if (
          [
            "pause",
            "photo",
            "map",
            "garage",
            "settings",
            "credits",
          ].includes(s)
        ) {
          if (s === "pause" && performance.now() - lockOut.current < 250) return;
          close();
        }
      }
      if (data === "map" && ["drive", "map"].includes(s))
        go(s === "map" ? "drive" : "map");
      if (data === "photo" && ["drive", "photo"].includes(s))
        go(s === "photo" ? "drive" : "photo");
    }
  }
  async function openGame(destination, regionId, run = null) {
    const ticket = ++navigation.current;
    E("");
    if (destination !== "garage" || !game.current) go("loading");
    const wanted = regionId ?? latest.current.prefs.region;
    try {
      if (game.current && game.current.region !== wanted) {
        // Let the loading screen paint before releasing and rebuilding the world.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (ticket !== navigation.current) return;
        game.current.dispose();
        game.current = null;
        pending.current = null;
        setCarLoading({});
        B(false);
      }
      if (!run && destination === "drive" && wanted !== latest.current.prefs.region) change({ region: wanted });
      if (!game.current) {
        pending.current ??= import("./engine/game").then((m) =>
          m.createGame(
            host.current,
            { ...latest.current.prefs, region: wanted },
            handle,
          ),
        );
        game.current = await pending.current;
        B(true);
      }
      if (ticket !== navigation.current) return;
      if (run) game.current.configure({ ...latest.current.prefs, ...run.settings, ...run.vehicle });
      await game.current.whenCarReady?.();
      if (ticket !== navigation.current) return;
      if (destination === "drive") await game.current.start(run?.vehicle.slot);
      if (ticket !== navigation.current) return;
      if (run) game.current.online(client, client.state().room, client.state().id);
      go(destination);
    } catch (e) {
      pending.current = null;
      if (ticket !== navigation.current) return;
      E(e.message);
      go("error");
    }
  }
  function panel(s) {
    K(screen === "pause" ? "pause" : "menu");
    if (s === "garage" && !game.current) openGame(s);
    else go(s);
  }
  function full() {
    (document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen?.()
    )?.catch(() => {});
  }
  useEffect(() => {
    save(prefs);
    const vehicle = self ? { car: self.car, paint: self.paint, finish: self.finish } :
      screen === "online" && preview ? { car: preview } : {};
    game.current?.configure({ ...prefs, ...(session.current?.settings ?? {}), ...vehicle });
  }, [prefs, self?.car, self?.paint, self?.finish, preview, screen === "online", ready]);
  // In the lobby, build the other drivers' cars before the race starts.
  useEffect(() => {
    if (room?.phase === "lobby" && ready) game.current?.prepareRemotes?.(room.players, id);
  }, [room, id, ready]);
  // The server's race state drives the car hold, gate markers and race reset in the engine.
  useEffect(() => {
    game.current?.race?.(network.race, id);
    // Results need the cursor for their buttons: release it without pausing the session.
    freeCursor.current = network.race?.phase === "results";
    // Race rewards: coins collected in a finished race go to the local profile once.
    const race = network.race;
    if (race?.phase === "results" && rewarded.current !== race.run + ":" + room?.code) {
      rewarded.current = race.run + ":" + room?.code;
      const mine = race.results?.find((r) => r.id === id)?.coins ?? 0;
      if (mine > 0) change({ coins: (latest.current.prefs.coins ?? 0) + mine });
    }
    if (freeCursor.current) document.exitPointerLock?.();
  }, [network.race, id]);
  useEffect(() => {
    if (room?.phase === "driving" && self) {
      if (session.current?.run !== room.run || session.current?.code !== room.code) {
        const run = { run: room.run, code: room.code, settings: room.settings,
          vehicle: { car: self.car, paint: self.paint, finish: self.finish, slot: self.slot } };
        session.current = run;
        openGame("drive", room.settings.region, run);
      } else game.current?.online(client, room, id);
    } else if (session.current) {
      session.current = null;
      navigation.current++;
      game.current?.online(client, null);
      go("online");
    }
  }, [room, id]);
  useEffect(() => {
    alive.current = true;
    // Start the engine behind the menu so the front end shows the live scene.
    openGame(invite ? "online" : "menu").finally(() => {
      if (alive.current) client.restore(invite);
    });
    const blur = () => {
      if (latest.current.screen === "drive") go("pause");
    };
    const lockChange = () => {
      if (!document.pointerLockElement && latest.current.screen === "drive" && !freeCursor.current) {
        lockOut.current = performance.now();
        go("pause");
      }
    };
    window.addEventListener("blur", blur);
    document.addEventListener("pointerlockchange", lockChange);
    return () => {
      alive.current = false;
      window.removeEventListener("blur", blur);
      document.removeEventListener("pointerlockchange", lockChange);
      client.dispose();
      if (pending.current)
        pending.current.then((g) => g.dispose()).catch(() => {});
    };
  }, []);
  const overlay = [
    "regions",
    "settings",
    "credits",
    "pause",
    "photo",
    "loading",
    "error",
  ].includes(screen);
  const gameView =
    ["drive", "pause", "garage", "photo", "map"].includes(screen) ||
    (["menu", "online"].includes(screen) && ready) ||
    (screen === "settings" && back === "pause");
  return (
    <main data-cockpit={screen === "drive" && hud.view === 3 ? "" : undefined}>
      <div
        className={screen === "drive" ? "scene driving" : "scene"}
        ref={host}
        style={{ visibility: gameView ? "visible" : "hidden" }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, down: true };
          if (screen === "drive") {
            if (e.button === 0 && !document.pointerLockElement) lockCursor();
          } else {
            e.target.setPointerCapture?.(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          if (screen === "drive") {
            const locked = document.pointerLockElement === host.current;
            const dx = locked ? e.movementX : drag.current ? e.clientX - drag.current.x : 0;
            const dy = locked ? e.movementY : drag.current ? e.clientY - drag.current.y : 0;
            drag.current = { x: e.clientX, y: e.clientY, down: Boolean(e.buttons) };
            if ((dx || dy) && (locked || Math.hypot(dx, dy) < 250)) game.current?.look(dx, dy);
            return;
          }
          if (drag.current?.down) {
            game.current?.orbit(e.clientX - drag.current.x, screen === "map" ? e.clientY - drag.current.y : 0);
            drag.current.x = e.clientX;
            drag.current.y = e.clientY;
          }
        }}
        onPointerUp={() => {
          if (drag.current) drag.current.down = false;
        }}
        onPointerLeave={() => {
          if (screen === "drive") drag.current = null;
        }}
        onPointerCancel={() => (drag.current = null)}
        onWheel={(e) => (screen === "map" ? game.current?.zoomMap(e.deltaY) : game.current?.orbit(0, e.deltaY))}
      />
      {screen === "menu" && (
        <FrontEnd
          prefs={prefs}
          ready={ready}
          car={game.current?.name}
          onMute={() => change({ muted: !prefs.muted })}
          onFullscreen={full}
          onSelect={(id) =>
            id === "drive" ? panel("regions") : panel(id)
          }
        />
      )}
      {screen === "online" && (
        <OnlineMenu carLoading={carLoading} client={client} state={network} invite={inviteCode} prefs={prefs} onPreview={setPreview} onResume={() => go("drive")}
          onClose={() => { navigation.current++; history.replaceState(null, "", "/"); setInviteCode(""); go("menu"); }} />
      )}
      {room?.phase === "driving" && network.race && screen === "drive" && (
        <RaceHud race={network.race} room={room} id={id} host={room.host === id}
          itemKey={keyLabel((prefs.bindings.item ?? defaultBindings.item)[0])}
          onRematch={(vote) => client.command({ type: "rematch", vote })}
          onLobby={() => client.command({ type: "lobby" })}
          onLeave={() => client.command({ type: "leave" })} />
      )}
      {room?.phase === "driving" && !network.race && ["drive", "pause"].includes(screen) && (
        <aside className="onlineDrive" aria-label="Session drivers">
          <strong>{status === "reconnecting" ? "Reconnecting…" : "Session drivers"}</strong>
          <ul>{room.players.map((p) => <li key={p.id}>{p.name}{p.connected ? "" : " · Disconnected"}</li>)}</ul>
          {screen === "drive" && <button onClick={() => go("pause")}>Session options</button>}
        </aside>
      )}
      {screen === "drive" && (
        <>
          <div className="gameTop">
            {/* In a race the race bar takes the top of the screen; the logo would sit under it. */}
            {!hud.racing && <Brand />}
            <button aria-label="Pause" onClick={() => go("pause")}>
              <Pause />
            </button>
          </div>
          <div className="navHUD">
            {game.current?.roads ? (
              <GeoMap roads={game.current.roads} lakes={game.current.lakes} route={game.current.route} hud={hud} />
            ) : (
              <RoadMap route={game.current?.route} hud={hud} />
            )}
          </div>
          {hud.recoveryReason && <button className="recoverHUD" onClick={() => game.current?.action("reset")}>
            {hud.recoveryReason} · {keyLabel(prefs.bindings.reset?.[0] || "KeyR")} to recover and repair
          </button>}
          <Tachometer hud={hud} />
          {hud.boost && (
            <div className="boostHud" data-testid="boost-hud" data-active={hud.boost.active}>
              <div><strong>Nitrous</strong><span>{hud.boost.active ? "Boosting" : hud.boost.charge > 0 ? boostKey : "Recharging"}</span></div>
              <meter aria-label="Nitrous charge" min="0" max="1" value={hud.boost.charge} />
              <div><span>Turbo</span><span>{Math.round(hud.boost.pressure * 100)}%</span></div>
            </div>
          )}
        </>
      )}
      {gameView && (prefs.debug || prefs.physicsDebug) && (
        <pre className="debug">
          {hud.backend} · {hud.resolution}
          {"\n"}
          {hud.fps} FPS · {hud.ms?.toFixed(1)} ms{"\n"}
          {hud.calls} draws · {hud.tris} triangles{"\n"}
          {hud.bodies} bodies · {hud.chunks} chunks
          {hud.diagnostics && "\n" + hud.diagnostics}
        </pre>
      )}
      {screen === "garage" && (
        <GarageDock prefs={prefs} change={change} carLoading={carLoading} onDrive={() => openGame("drive")} onClose={() => go("menu")} />
      )}
      {screen === "map" && (
        <button className="mapClose" aria-label="Close map" onClick={close}>
          <X size={20} />
        </button>
      )}
      {overlay && (
        <div
          className={
            "overlay " + (["garage", "photo"].includes(screen) ? "side" : "")
          }
        >
          <article>
            <div className="panelTop">
              <Brand />
              {!["loading", "error"].includes(screen) && (
                <button
                  aria-label="Close"
                  onClick={() =>
                    ["credits", "garage", "regions"].includes(screen)
                      ? go("menu")
                      : close()
                  }
                >
                  <X size={20} />
                </button>
              )}
            </div>
            {screen === "loading" ? (
              <>
                <h2>Loading terrain…</h2>
                <p>Preparing terrain, vehicle and physics.</p>
              </>
            ) : screen === "error" ? (
              <>
                <h2>Engine unavailable</h2>
                <p>{error}</p>
                <button onClick={() => go(room ? "online" : "menu")}>{room ? "View lobby" : "Main menu"}</button>
              </>
            ) : null}
            {screen === "settings" && (
              <>
                <h2>Settings</h2>
                <div className="tabs">
                  <button
                    className={!controls ? "active" : ""}
                    onClick={() => J(false)}
                  >
                    Preferences
                  </button>
                  <button
                    className={controls ? "active" : ""}
                    onClick={() => J(true)}
                  >
                    Controls
                  </button>
                </div>
                {controls ? (
                  <DrivingSettings prefs={prefs} change={change} />
                ) : (
                  <>
                    <label>
                      Graphics preset
                      <select
                        value={prefs.preset}
                        onChange={(e) =>
                          change({
                            preset: e.target.value,
                            scale: presets[e.target.value],
                          })
                        }
                      >
                        {Object.keys(presets).map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Resolution · {Math.round(prefs.scale * 100)}%
                      <input
                        type="range"
                        min=".5"
                        max="1.5"
                        step=".05"
                        value={prefs.scale}
                        onChange={(e) => change({ scale: +e.target.value })}
                      />
                    </label>
                    <label>
                      Adaptive resolution
                      <input
                        type="checkbox"
                        checked={prefs.adaptive}
                        onChange={(e) => change({ adaptive: e.target.checked })}
                      />
                    </label>
                    <Atmosphere prefs={prefs} change={change} />
                    <label>
                      Master volume
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step=".01"
                        value={prefs.volume}
                        onChange={(e) => change({ volume: +e.target.value })}
                      />
                    </label>
                    <RangeSetting name="effectsVolume" title="Effects volume" prefs={prefs} change={change} />
                    <RangeSetting name="musicVolume" title="Music volume" prefs={prefs} change={change} />
                    <RangeSetting name="boostEffects" title="Boost visual intensity" prefs={prefs} change={change} />
                    <RangeSetting name="damageIntensity" title="Cosmetic damage" prefs={prefs} change={change} />
                    <label>Physics inspection<input type="checkbox" checked={prefs.physicsDebug}
                      onChange={e => change({physicsDebug:e.target.checked})}/></label>
                    <label>
                      Performance overlay
                      <input
                        type="checkbox"
                        checked={prefs.debug}
                        onChange={(e) => change({ debug: e.target.checked })}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            {screen === "pause" && (
              <>
                <h2>Paused</h2>
                {[
                  ["Resume", () => go("drive")],
                  [
                    "Reset vehicle",
                    () => {
                      go("drive");
                      game.current.action("reset");
                    },
                  ],
                  ["Settings", () => panel("settings")],
                  ...(room ? [
                    ["View lobby", () => go("online")],
                    ["Leave room", () => client.command({ type: "leave" })],
                  ] : [["Main menu", () => go("menu")]]),
                ].map(([n, f]) => (
                  <button className="row" key={n} onClick={f}>
                    {n}
                    <ChevronRight size={17} />
                  </button>
                ))}
              </>
            )}
            {screen === "photo" && (
              <>
                <h2>Photo mode</h2>
                <Atmosphere prefs={prefs} change={change} />
                <p>Drag to orbit · Scroll to zoom</p>
                <button onClick={() => game.current.capture()}>
                  Save photograph
                </button>
              </>
            )}
            {screen === "regions" && (
              <>
                <h2>Free Roam</h2>
                <p>Choose where to drive. {prefs.arcadeBoost && prefs.drivingMode !== "Simulation" &&
                  `Hold ${boostKey} while accelerating to boost.`}</p>
                {regions.map((r) => (
                  <button
                    className="row region"
                    key={r.id}
                    aria-label={r.name}
                    onClick={() => openGame("drive", r.id)}
                  >
                    <span>
                      <strong>{r.name}</strong>
                      <small>{r.detail}</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                ))}
              </>
            )}
            {screen === "credits" && (
              <>
                <h2>Credits</h2>
                <p>Horizon Velocity · Alpine Frontier</p>
                <p>
                  Built with Three.js, Rapier, React and Lucide. Original
                  generated menu artwork and synthesized engine audio.
                </p>
                <p>
                  Ferrari 458 Italia by vicent091036 (CC BY 4.0) · BMW M3 G80
                  by Nieve5677 (CC BY 4.0) · 2009 Bugatti Veyron 16.4 by
                  OUTPISTON (CC BY-NC-SA 4.0) · Aston Martin DB10 by vecarz (CC
                  BY-NC 4.0). Environment textures and HDRI from Poly Haven.{" "}
                  <a
                    href="https://creativecommons.org/licenses/by/4.0/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    License
                  </a>
                </p>
                <p>
                  Pokhara region: map data © OpenStreetMap contributors,
                  available under the Open Database Licence (ODbL). Additional
                  building footprints © Microsoft (Global ML Building Footprints,
                  ODbL). Tree cover © ESA WorldCover project 2021, contains
                  modified Copernicus Sentinel data (CC BY 4.0). Elevation:
                  Copernicus DEM GLO-30 © DLR e.V. 2010-2014 and © Airbus
                  Defence and Space GmbH 2014-2018, provided under COPERNICUS
                  by the European Union and ESA.{" "}
                  <a
                    href="https://www.openstreetmap.org/copyright"
                    target="_blank"
                    rel="noreferrer"
                  >
                    OSM copyright
                  </a>
                </p>
              </>
            )}
          </article>
        </div>
      )}
    </main>
  );
}
// Liquid glass lens: Chromium can run an SVG filter on what is behind an element
// (backdrop-filter: url()), which bends the scene near each panel's edges like thick glass.
// Other browsers get the same clear glass without the bending.
// The lens (an SVG filter re-run over the moving 3D scene every frame) is off: it costs too
// much on weaker GPUs. The glass keeps its rim and sheen without it.
const edge = (axis) =>
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='100' height='100' preserveAspectRatio='none'><defs><linearGradient id='g' x1='0' y1='0' x2='${axis === "x" ? 1 : 0}' y2='${axis === "x" ? 0 : 1}'><stop offset='0' stop-color='${axis === "x" ? "#000" : "#000"}'/><stop offset='0.14' stop-color='${axis === "x" ? "#800000" : "#008000"}'/><stop offset='0.86' stop-color='${axis === "x" ? "#800000" : "#008000"}'/><stop offset='1' stop-color='${axis === "x" ? "#ff0000" : "#00ff00"}'/></linearGradient></defs><rect width='100' height='100' fill='url(#g)'/></svg>`,
  );
function GlassLens() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <filter id="liquidLens" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feImage href={edge("x")} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="ex" />
        <feImage href={edge("y")} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="ey" />
        <feComposite in="ex" in2="ey" operator="arithmetic" k2="1" k3="1" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale="38" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}
createRoot(document.getElementById("root")).render(<App />);
