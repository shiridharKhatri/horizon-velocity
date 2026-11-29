import { DrivingSettings, RangeSetting, keyLabel } from "./DrivingSettings.jsx";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Flag,
  Volume2,
  VolumeX,
  ChevronRight,
  X,
  Pause,
  Camera,
} from "lucide-react";
import { defaults, presets, readSave, save } from "./state";
import { circuit } from "./config/race";
import { handling } from "./config/handling";
import { regions, regionById } from "./config/regions";
import { cars, carById } from "./config/cars";
import { createOnlineClient } from "./online/client.js";
import { OnlineMenu } from "./online/OnlineMenu.jsx";
import "./style.css";

const invite = /^\/join\/([^/]+)\/?$/.exec(location.pathname)?.[1]?.toUpperCase() ?? "";

// Main menu entries: [id, label, detail].
const menu = [
  ["drive", "Free Roam", "Alpine Frontier · open roads"],
  ["online", "Online", "Private sessions with friends"],
  ["race", "Time Trial", "Alpine Circuit · Vista time trial"],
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
          <span>
            {prefs.races} circuit runs
          </span>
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
const fmt = (t) => new Date((t || 0) * 1000).toISOString().slice(14, 22);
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
/** North-up road network for real regions; the minimap follows the player. */
function GeoMap({ roads, lakes, hud, large }) {
  if (!roads?.length) return null;
  const x = hud.x || 0,
    z = hud.z || 0;
  const box = large ? [-1600, -1600, 3200, 3200] : [x - 380, z - 380, 760, 760];
  const line = (pts) =>
    "M" + pts.reduce((s, v, i) => s + (i % 2 ? "," : i ? " L" : "") + v, "");
  return (
    <svg
      className={large ? "atlas" : "minimap"}
      viewBox={box.join(" ")}
      aria-label="Road map"
    >
      {lakes?.map((l, i) => (
        <path key={i} d={l.rings.map((r) => line(r) + " Z").join(" ")} fill="#36586a" fillRule="evenodd" />
      ))}
      {roads.map((r, i) => (
        <path
          key={i}
          d={line(r.pts)}
          fill="none"
          stroke={["primary", "secondary", "tertiary"].includes(r.kind) ? "#f1e7c8" : "#a9ada3"}
          strokeWidth={(large ? 1.6 : 1) * (["primary", "secondary"].includes(r.kind) ? 9 : 5)}
          strokeLinecap="round"
        />
      ))}
      <path
        transform={`translate(${x} ${z}) rotate(${180 - ((hud.heading || 0) * 180) / Math.PI}) scale(${large ? 2.4 : 1.9})`}
        d="M0 -18L13 14L0 8L-13 14Z"
        fill="#ffc959"
        stroke="#272c27"
        strokeWidth="3"
      />
    </svg>
  );
}
function RoadMap({ route, hud, large }) {
  if (!route?.length) return null;
  const xs = route.map((p) => p.x),
    zs = route.map((p) => -p.z),
    x = Math.min(...xs) - 35,
    y = Math.min(...zs) - 35,
    w = Math.max(...xs) - x + 35,
    h = Math.max(...zs) - y + 35;
  return (
    <svg
      className={large ? "atlas" : "minimap"}
      viewBox={[x, y, w, h].join(" ")}
      aria-label="Map of Alpine Frontier"
    >
      <path
        d={"M" + route.map((p) => p.x + "," + -p.z).join(" L") + " Z"}
        fill="none"
        stroke="#e4e5d9"
        strokeWidth={large ? 4 : 10}
      />
      {hud.race?.cp && (
        <circle
          cx={hud.race.cp.x}
          cy={-hud.race.cp.z}
          r="13"
          fill="#fac95d"
        />
      )}
      <circle cx={0} cy={0} r="8" fill="#94cba8" />
      <path
        transform={`translate(${hud.x || 0} ${-hud.z || 0}) rotate(${((hud.heading || 0) * 180) / Math.PI})`}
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
    [result, F] = useState({}),
    [controls, J] = useState(false),
    [network, setNetwork] = useState({}),
    [preview, setPreview] = useState(null),
    [inviteCode, setInviteCode] = useState(invite);
  const net = useRef(null), session = useRef(null), navigation = useRef(0);
  if (!net.current) net.current = createOnlineClient(setNetwork);
  const client = net.current;
  const { room, id, status } = network;
  const self = room?.players.find((p) => p.id === id);
  const host = useRef(),
    game = useRef(),
    pending = useRef(),
    latest = useRef({}),
    drag = useRef(null),
    lockOut = useRef(0),
    alive = useRef(true);
  latest.current = { screen, prefs, back };
  const change = (o) => P((s) => ({ ...s, ...o }));
  function lockCursor() {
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
              : "paused",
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
      if (s !== "menu") H(data);
    } else if (type === "finish") {
      F({ kind: "trial", time: data });
      if (!latest.current.prefs.best || data < latest.current.prefs.best)
        change({ best: data });
      go("result");
    } else if (type === "raceFinish") {
      const p = latest.current.prefs;
      const pb = !p.bestRace || data.time < p.bestRace;
      F({ ...data, pb });
      change({
        races: p.races + 1,
        wins: p.wins,
        bestRace: pb ? data.time : p.bestRace,
        bestLap:
          !p.bestLap || data.bestLap < p.bestLap ? data.bestLap : p.bestLap,
      });
      go("result");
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
            "race",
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
  async function openGame(destination, race = false, regionId, run = null) {
    const ticket = ++navigation.current;
    // race: false (free roam), "trial" or "circuit". regionId switches world if needed.
    E("");
    go("loading");
    const wanted = regionId ?? latest.current.prefs.region;
    try {
      if (game.current && game.current.region !== wanted) {
        // A different region is a different world: rebuild the engine for it.
        game.current.dispose();
        game.current = null;
        pending.current = null;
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
      if (destination === "drive") await game.current.start(race, run?.vehicle.slot);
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
    if (s === "garage") openGame(s);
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
  useEffect(() => {
    if (room?.phase === "driving" && self) {
      if (session.current?.run !== room.run || session.current?.code !== room.code) {
        const run = { run: room.run, code: room.code, settings: room.settings,
          vehicle: { car: self.car, paint: self.paint, finish: self.finish, slot: self.slot } };
        session.current = run;
        openGame("drive", false, room.settings.region, run);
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
      if (!document.pointerLockElement && latest.current.screen === "drive") {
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
    "race",
    "pause",
    "photo",
    "result",
    "loading",
    "error",
    "garage",
  ].includes(screen);
  const gameView =
    ["drive", "pause", "garage", "photo", "map", "result"].includes(screen) ||
    (["menu", "online"].includes(screen) && ready) ||
    (screen === "settings" && back === "pause");
  return (
    <main>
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
        <OnlineMenu client={client} state={network} invite={inviteCode} prefs={prefs} onPreview={setPreview} onResume={() => go("drive")}
          onClose={() => { navigation.current++; history.replaceState(null, "", "/"); setInviteCode(""); go("menu"); }} />
      )}
      {room?.phase === "driving" && ["drive", "pause"].includes(screen) && (
        <aside className="onlineDrive" aria-label="Session drivers">
          <strong>{status === "reconnecting" ? "Reconnecting…" : "Session drivers"}</strong>
          <ul>{room.players.map((p) => <li key={p.id}>{p.name}{p.connected ? "" : " · Disconnected"}</li>)}</ul>
          {screen === "drive" && <button onClick={() => go("pause")}>Session options</button>}
        </aside>
      )}
      {screen === "drive" && (
        <>
          <div className="gameTop">
            <Brand />
            <button aria-label="Pause" onClick={() => go("pause")}>
              <Pause />
            </button>
          </div>
          <div className="navHUD">
            {game.current?.roads ? (
              <GeoMap roads={game.current.roads} lakes={game.current.lakes} hud={hud} />
            ) : (
              <RoadMap route={game.current?.route} hud={hud} />
            )}
          </div>
          {hud.recoveryReason && <button className="recoverHUD" onClick={() => game.current?.action("reset")}>
            {hud.recoveryReason} · {keyLabel(prefs.bindings.reset?.[0] || "KeyR")} to recover and repair
          </button>}
          <div className="gauge">
            <small>GEAR {hud.gear ?? 1}</small>
            <strong data-testid="speed" data-camera={hud.view ?? 0}>
              {Math.round(hud.speed || 0)}
            </strong>{" "}
            KM/H
            <meter min="0" max="9000" value={hud.rpm || 0} />
            {hud.damage > 0.02 && (
              <small className="damage">
                DAMAGE {Math.round(hud.damage * 100)}%
              </small>
            )}
          </div>
          {hud.race && hud.race.phase !== "finished" && (
            <div className="raceHUD" data-testid="race-hud">
              {hud.race.kind === "circuit" ? (
                <>
                  <span>
                    LAP {hud.race.lap}/{hud.race.laps}
                  </span>
                </>
              ) : (
                <span>
                  GATE {hud.race.gate}/{hud.race.gates}
                </span>
              )}
              <span>{fmt(hud.race.time)}</span>
            </div>
          )}
          {hud.race?.phase === "countdown" && (
            <div className="countdown" data-testid="countdown">
              {hud.race.countdown}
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
                    ["result", "credits", "race", "garage", "regions"].includes(screen)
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
                <h2>Loading pass…</h2>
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
            {screen === "garage" && (
              <>
                <small>GARAGE</small>
                <h2>{carById(prefs.car).name}</h2>
                <label>
                  Vehicle
                  <select value={prefs.car} onChange={(e) => change({ car: e.target.value })}>
                    {cars.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Body paint
                  <input
                    type="color"
                    value={prefs.paint}
                    onChange={(e) => change({ paint: e.target.value })}
                  />
                </label>
                <label>
                  Finish
                  <select
                    value={prefs.finish}
                    onChange={(e) => change({ finish: e.target.value })}
                  >
                    <option value="gloss">Gloss</option>
                    <option value="matte">Matte</option>
                  </select>
                </label>
                <p>Drag to orbit · Scroll to zoom</p>
                <button className="launch" onClick={() => openGame("drive")}>
                  Enter free roam <ArrowRight />
                </button>
              </>
            )}
            {screen === "race" && (
              <>
                <Flag />
                <h2>{circuit.name}</h2>
                <p>Practice the circuit over {circuit.laps} solo laps. Pass every gate in order to record a time.</p>
                <label>
                  Best race · best lap
                  <strong>
                    {prefs.bestRace ? fmt(prefs.bestRace) : "—"} ·{" "}
                    {prefs.bestLap ? fmt(prefs.bestLap) : "—"}
                  </strong>
                </label>
                <button
                  className="launch"
                  onClick={() => openGame("drive", "circuit", "alpine")}
                >
                  Start circuit practice <ArrowRight />
                </button>
                <h3>Vista time trial</h3>
                <p>One solo lap through all 12 gates.</p>
                <label>
                  Personal best
                  <strong>{prefs.best ? fmt(prefs.best) : "—"}</strong>
                </label>
                <button onClick={() => openGame("drive", "trial", "alpine")}>
                  Start time trial <ArrowRight />
                </button>
              </>
            )}
            {screen === "result" && (
              <>
                <Flag />
                {result.kind === "circuit" ? (
                  <>
                    <h2>Practice complete</h2>
                    <p>
                      {fmt(result.time)} · best lap {fmt(result.bestLap)}
                      {result.pb ? " · new personal best" : ""}
                    </p>
                  </>
                ) : (
                  <>
                    <h2>Lap complete</h2>
                    <p>{fmt(result.time)}</p>
                  </>
                )}
                <button onClick={() => openGame("drive", result.kind)}>
                  Drive again
                </button>
                <button onClick={() => go("menu")}>Main menu</button>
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
                <p>Choose where to drive.</p>
                {regions.map((r) => (
                  <button
                    className="row region"
                    key={r.id}
                    aria-label={r.name}
                    onClick={() => openGame("drive", false, r.id)}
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
createRoot(document.getElementById("root")).render(<App />);
