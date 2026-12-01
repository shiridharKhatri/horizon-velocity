import React, { useEffect, useRef, useState } from "react";
import { cars } from "../config/cars.js";
import { ITEM_LABEL } from "../gameplay/powerups.js";

/** mm:ss.cc */
export const raceTime = (s) => {
  if (s == null || !Number.isFinite(s)) return "—";
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${r.toFixed(2).padStart(5, "0")}`;
};

/** Re-render at 10 Hz while a race is live (the clock and countdown are computed at render). */
function useTicker(active) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, [active]);
}

/**
 * Online race overlay: grid countdown, position/lap/time, live standings, results and rematch.
 * `race` is the server's race view (src/online/client.js), `room` the lobby.
 */
export function RaceHud({ race, room, id, host, itemKey = "X", onRematch, onLobby, onLeave }) {
  useTicker(race && race.phase !== "results");
  // Lap banner: shown for a couple of seconds whenever our lap count goes up.
  const lapSeen = useRef({ run: null, lap: 0, at: 0 });
  const myLap = race?.standings?.find((r) => r.id === id)?.lap ?? 0;
  if (race && (lapSeen.current.run !== race.run)) lapSeen.current = { run: race.run, lap: myLap, at: 0 };
  else if (race && myLap > lapSeen.current.lap) lapSeen.current = { run: race.run, lap: myLap, at: performance.now() };
  if (!race) return null;
  const now = performance.now();
  const name = (pid) => room?.players.find((p) => p.id === pid)?.name ?? "Driver";
  const me = race.standings?.find((r) => r.id === id);
  const clock = race.phase === "running" ? race.clock + (now - race.clockAt) / 1000 : race.clock;
  const go = race.goAt == null ? null : (race.goAt - now) / 1000;

  if (race.phase === "results") {
    const voted = race.rematch?.includes(id);
    const present = room?.players.filter((p) => p.connected).length ?? 0;
    const canLobby = room?.public || host;
    return (
      <section className="overlay raceResults" aria-label="Race results">
        <article>
          <small>{race.name} · {race.laps} laps</small>
          <h2>Results</h2>
          <ol className="resultsTable">
            {race.results.map((r) => (
              <li key={r.id} className={r.id === id ? "you" : ""}>
                <b>{r.position ?? "DNF"}</b>
                <span><strong>{r.name}{r.id === id ? " (you)" : ""}</strong><small>{cars.find((c) => c.id === r.car)?.name}</small></span>
                <span className="time">{raceTime(r.time)}<small>best {raceTime(r.best)}{r.coins ? ` · ${r.coins} coins` : ""}</small></span>
              </li>
            ))}
          </ol>
          <div className="onlineActions">
            <button className="launch" onClick={() => onRematch(!voted)}>
              {voted ? "Cancel rematch" : "Rematch"} · {race.rematch?.length ?? 0}/{present}
            </button>
            {canLobby && <button onClick={onLobby}>Back to lobby</button>}
            <button onClick={onLeave}>Leave</button>
          </div>
          <p className="onlineNote">A rematch starts on the same track when every driver votes for it.</p>
        </article>
      </section>
    );
  }

  return (
    <>
      {race.phase === "grid" && (go == null || go > 3) && (
        <div className="raceIntro" aria-live="polite">
          <small>Online race</small>
          <h2>{race.name}</h2>
          <p>{race.laps} {race.laps === 1 ? "lap" : "laps"} · {race.standings?.length ?? 0} drivers · power-ups {race.powerUps ? "on" : "off"}</p>
        </div>
      )}
      {race.phase === "grid" && (
        <div className="raceCountdown" role="timer" aria-label="Race start" data-testid="countdown">
          {go == null || go > 3 ? <small>{go == null ? "Getting everyone on the grid…" : "Get ready"}</small> : <strong key={Math.ceil(go)}>{go > 0 ? Math.ceil(go) : "GO"}</strong>}
        </div>
      )}
      {race.phase === "running" && lapSeen.current.at && now - lapSeen.current.at < 2200 && me?.finish == null && (
        <div className="lapBanner" role="status" key={lapSeen.current.lap}>
          {lapSeen.current.lap === race.laps - 1 ? "Final lap" : `Lap ${lapSeen.current.lap + 1}/${race.laps}`}
        </div>
      )}
      {race.powerUps && race.phase !== "results" && (
        <div className="itemSlot" data-testid="item-slot" data-item={race.item ?? ""}>
          <span className={"itemIcon " + (race.item ?? "empty")} aria-hidden="true" />
          <div><strong>{race.item ? ITEM_LABEL[race.item] : "No item"}</strong>
            <small>{race.item ? `Press ${itemKey}` : "Drive through a box"}</small></div>
          <span className="coins" aria-label="Coins">{me?.coins ?? 0}</span>
        </div>
      )}
      {race.phase === "running" && clock < 1.2 && (
        <div className="raceCountdown go" aria-hidden="true"><strong>GO</strong></div>
      )}
      <div className="raceHUD" data-testid="race-hud">
        <span><b>P{me?.position ?? "–"}</b><small>/{race.standings?.length ?? 0}</small></span>
        <span>LAP <b>{Math.min(race.laps, (me?.lap ?? 0) + 1)}</b><small>/{race.laps}</small></span>
        <span className="clock">{raceTime(clock)}</span>
        <span>GATE <b>{(me?.next ?? 0) + 1}</b><small>/{race.gates}</small></span>
      </div>
      {me?.finish != null && (
        <div className="raceBanner" role="status">Finished P{me.position} · {raceTime(me.finish)}{race.closeAt ? ` · results in ${Math.ceil(Math.max(0, race.closeAt - now) / 1000)} s` : ""}</div>
      )}
      {me?.finish == null && race.closeAt && (
        <div className="raceBanner" role="status">Race ends in {Math.ceil(Math.max(0, race.closeAt - now) / 1000)} s</div>
      )}
      <ol className="raceStandings" aria-label="Standings">
        {race.standings?.map((r) => (
          <li key={r.id} className={r.id === id ? "you" : ""}>
            <b>{r.position}</b><span>{name(r.id)}</span>
            <small>{room?.players.find((p) => p.id === r.id)?.connected === false ? "Disconnected"
              : r.finish != null ? raceTime(r.finish) : `L${Math.min(race.laps, r.lap + 1)}`}</small>
          </li>
        ))}
      </ol>
    </>
  );
}
