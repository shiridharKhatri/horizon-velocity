import React, { useEffect, useState } from "react";
import { cars } from "../config/cars.js";
import { regions } from "../config/regions.js";
import { circuits } from "../config/circuits.js";
import { invitation } from "./client.js";
import { maxPlayers, minPlayers } from "./protocol.js";

/** Seconds left on the lobby's start countdown, refreshed while one runs. */
function useCountdown(startsAt) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (startsAt == null) return;
    const timer = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(timer);
  }, [startsAt]);
  // Read the clock at render time: a stored reading would be stale on the first frame.
  return startsAt == null ? null : Math.max(0, Math.ceil((startsAt - performance.now()) / 1000));
}

export function OnlineMenu({ client, state, invite, prefs, onPreview, onClose, onResume, carLoading }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState(invite);
  const [car, setCar] = useState(prefs.car);
  const [notice, setNotice] = useState("");
  const { room, id, status, error, busy } = state;
  const self = room?.players.find((p) => p.id === id);
  const host = room?.host === id;
  const disabled = status !== "connected" || busy;
  const seconds = useCountdown(room?.startsAt ?? null);
  const command = (type, fields = {}) => client.command({ type, ...fields });
  const setting = (field, value) => command("settings", { ...room.settings, [field]: value });
  const enter = (type) => client.enter({ type, name, code, car, region: prefs.region, paint: prefs.paint, finish: prefs.finish });
  const link = room ? invitation(room.code) : "";
  const localLink = link.startsWith("http:");
  const present = room?.players.filter((p) => p.connected) ?? [];
  const allReady = present.length >= minPlayers && present.every((p) => p.ready);
  const trackName = (rid) => regions.find((r) => r.id === rid)?.name;
  const carName = (cid) => cars.find((c) => c.id === cid)?.name;
  const carSelect = (value, change, locked) => (
    <label>Vehicle<select value={value} onChange={(e) => change(e.target.value)} disabled={locked}>
      {cars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
  );
  const waiting = room && room.phase === "lobby" && seconds == null && (present.length < minPlayers
    ? `Waiting for drivers · ${present.length}/${room.settings.capacity}. Races need at least ${minPlayers}.`
    : !allReady ? "Waiting for everyone to be ready."
    : !room.public ? (host ? "Everyone is ready. Start the race when you like." : "Everyone is ready. Waiting for the host to start.")
    : "");
  return (
    <section className="overlay onlineOverlay" aria-label="Online">
      <article className="onlinePanel">
        <header className="onlineHeader">
          <h2>{room ? (room.public ? "Quick Race lobby" : "Private lobby") : invite ? "Join friend" : "Online"}</h2>
          {!room && <button onClick={onClose}>Main menu</button>}
        </header>
        {(carLoading.loading || carLoading.error) && <p role="status">{carLoading.error || "Loading vehicle…"}</p>}
        {error && <p role="alert">{error}</p>}
        {status === "reconnecting" && <p role="status">Reconnecting to your lobby…</p>}
        {!self ? (
          <form onSubmit={(e) => { e.preventDefault(); enter(e.nativeEvent.submitter?.value || (invite ? "join" : "quick")); }}>
            <label>Display name<input value={name} placeholder="Optional · a temporary one is made" onChange={(e) => setName(e.target.value)} maxLength={24} /></label>
            {carSelect(car, (value) => { setCar(value); onPreview(value); }, busy)}
            <p className="onlineNote">Up to {maxPlayers} drivers per race, at least {minPlayers}. Everyone is a real player; there are no AI drivers.</p>
            <div className="onlineActions">
              {!invite && <button className="launch" value="quick" disabled={busy || status === "reconnecting"}>Quick Race</button>}
              {!invite && <button value="create" disabled={busy || status === "reconnecting"}>Create private lobby</button>}
            </div>
            <label>Friend's code<input value={code} maxLength={12} spellCheck={false} placeholder="From an invitation"
              onChange={(e) => setCode(e.target.value.trim().toUpperCase())} /></label>
            <div className="onlineActions">
              <button className={invite ? "launch" : ""} value="join" disabled={busy || status === "reconnecting" || !code}>Join friend</button>
            </div>
            {status === "connecting" && <p role="status">{busy ? "Finding a lobby…" : "Connecting…"}</p>}
          </form>
        ) : (
          <>
            {seconds != null && room.phase === "lobby" && (
              <div className="lobbyCountdown" role="timer" aria-label="Race starts in">
                <span>Race starts in</span><strong>{seconds}</strong>
                <small>{trackName(room.public ? leading(room.votes) ?? room.settings.region : room.settings.region)}</small>
              </div>
            )}
            {waiting && <p className="onlineNote" role="status">{waiting}</p>}
            {room.phase === "driving" && <p role="status">Race in progress on {trackName(room.settings.region)}.</p>}
            <h3>Drivers <span>{room.players.length}/{room.settings.capacity}</span></h3>
            <ul className="pitRoster">
              {room.players.map((p) => (
                <li key={p.id}>
                  <span className="paintChip" style={{ background: p.paint }} aria-hidden="true" />
                  <div><strong>{p.name}{p.id === id ? " (you)" : ""}</strong>
                    <small>{carName(p.car)}{p.id === room.host ? " · Host" : ""}{room.public && p.vote ? " · votes " + trackName(p.vote) : ""}</small></div>
                  <span className={p.connected && p.ready ? "raceReady" : ""}>{!p.connected ? "Disconnected" : p.ready ? "Ready" : "Preparing"}</span>
                  {host && p.id !== id && <button aria-label={`Remove ${p.name}`} disabled={disabled} onClick={() => command("remove", { id: p.id })}>Remove</button>}
                  {room.public && p.id !== id && <button aria-label={`Report ${p.name}`} disabled={disabled} onClick={() => command("report", { id: p.id })}>Report</button>}
                </li>
              ))}
            </ul>
            {state.notice && <p role="status">{state.notice}</p>}
            {carSelect(self.car, (value) => command("car", { car: value }), disabled || room.phase !== "lobby")}
            {room.public ? (
              <fieldset className="trackVote" disabled={disabled || room.phase !== "lobby"}>
                <legend>Vote for the track</legend>
                {regions.map((r) => (
                  <button key={r.id} aria-pressed={self.vote === r.id} onClick={() => command("vote", { region: self.vote === r.id ? null : r.id })}>
                    <span>{r.name}<small>{circuits[r.id] ? ` · race, ${circuits[r.id].laps} laps` : " · free roam"}</small></span><b aria-label="votes">{room.votes?.[r.id] ?? 0}</b>
                  </button>
                ))}
              </fieldset>
            ) : host ? <fieldset disabled={disabled || room.phase !== "lobby"}>
              <label>Map<select value={room.settings.region} onChange={(e) => setting("region", e.target.value)}>
                {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select></label>
              <label>Power-ups<select value={room.settings.powerUps === false ? "off" : "on"} onChange={(e) => setting("powerUps", e.target.value === "on")}>
                <option value="on">On · pickups and boost pads</option>
                <option value="off">Off · conventional race</option>
              </select></label>
              <label>Driver limit<select value={room.settings.capacity} onChange={(e) => setting("capacity", +e.target.value)}>
                {Array.from({ length: (room.limit ?? maxPlayers) - 1 }, (_, i) => i + 2)
                  .map((n) => <option key={n} disabled={n < room.players.length}>{n}</option>)}
              </select></label>
              {[
                ["weather", "Weather", ["Clear", "Light rain", "Heavy rain"]],
                ["hour", "Time of day", ["Morning", "Afternoon", "Sunset", "Night"]],
              ].map(([field, title, options]) => (
                <label key={field}>{title}<select value={room.settings[field]} onChange={(e) => setting(field, e.target.value)}>
                  {options.map((o) => <option key={o}>{o}</option>)}
                </select></label>
              ))}
            </fieldset> : <label>Map<strong>{trackName(room.settings.region)}</strong></label>}
            <div className="onlineActions">
              {room.phase === "driving" ? <button className="launch" onClick={onResume}>Resume driving</button> : <button className={!host ? "launch" : ""} disabled={disabled}
                onClick={() => command("ready", { ready: !self.ready })}>{self.ready ? "Cancel ready" : "Ready up"}</button>}
              {host && (room.phase === "lobby"
                ? <button className="launch" disabled={disabled || !allReady || seconds != null} onClick={() => command("start")}>Start race</button>
                : <button disabled={disabled} onClick={() => command("lobby")}>Return everyone to lobby</button>)}
              <button disabled={busy} onClick={() => command("leave")}>Leave lobby</button>
            </div>
            <div className="pitCode">
              <span>{room.public ? "Invite a friend to this lobby" : "Invitation"} · <strong aria-label="Room code">{room.code}</strong></span>
              <button disabled={!link} onClick={async () => {
                try { await navigator.clipboard.writeText(link); setNotice("Invitation copied."); }
                catch { setNotice("Select the invitation link below to copy it."); }
              }}>Copy invitation link</button>
            </div>
            {!link && <p>Invitation links require an HTTPS game address.</p>}
            {link && <input className="inviteLink" aria-label="Invitation link" readOnly value={link} onFocus={(e) => e.target.select()} />}
            {localLink && <p className="onlineNote">Local test link. Everyone joining needs access to this server.</p>}
            {notice && <p role="status">{notice}</p>}
          </>
        )}
      </article>
    </section>
  );
}

/** The track with the most votes, or null when nobody has voted (ties: undecided). */
function leading(votes) {
  if (!votes) return null;
  const entries = Object.entries(votes).sort((a, b) => b[1] - a[1]);
  return entries[0]?.[1] > 0 && entries[0][1] !== entries[1]?.[1] ? entries[0][0] : null;
}
