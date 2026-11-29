import React, { useState } from "react";
import { cars } from "../config/cars.js";
import { regions } from "../config/regions.js";
import { invitation } from "./client.js";
import { maxPlayers } from "./protocol.js";

export function OnlineMenu({ client, state, invite, prefs, onPreview, onClose, onResume }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState(invite);
  const [car, setCar] = useState(prefs.car);
  const [region, setRegion] = useState(prefs.region);
  const [notice, setNotice] = useState("");
  const { room, id, status, error, busy } = state;
  const self = room?.players.find((p) => p.id === id);
  const host = room?.host === id;
  const disabled = status !== "connected" || busy;
  const command = (type, fields = {}) => client.command({ type, ...fields });
  const setting = (field, value) => command("settings", { ...room.settings, [field]: value });
  const enter = (type) => client.enter({ type, name, code, car, region, paint: prefs.paint, finish: prefs.finish });
  const link = room ? invitation(room.code) : "";
  const localLink = link.startsWith("http:");
  const ready = room?.players.length >= 2 && room.players.every((p) => p.connected && p.ready);
  const carSelect = (value, change, locked) => (
    <label>Vehicle<select value={value} onChange={(e) => change(e.target.value)} disabled={locked}>
      {cars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select></label>
  );
  const mapSelect = (value, change) => (
    <label>Map<select value={value} onChange={(e) => change(e.target.value)}>
      {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
    </select></label>
  );
  return (
    <section className="overlay onlineOverlay" aria-label="Online">
      <article className="onlinePanel">
        <header className="onlineHeader">
          <h2>{room ? "Private lobby" : invite ? "Join private room" : "Online"}</h2>
          {!room && <button onClick={onClose}>Main menu</button>}
        </header>
        {error && <p role="alert">{error}</p>}
        {status === "reconnecting" && <p role="status">Reconnecting to your room…</p>}
        {!self ? (
          <form onSubmit={(e) => { e.preventDefault(); enter(e.nativeEvent.submitter?.value || "join"); }}>
            <label>Display name<input value={name} placeholder="Driver alias" onChange={(e) => setName(e.target.value)} required maxLength={24} /></label>
            {carSelect(car, (value) => { setCar(value); onPreview(value); }, busy)}
            {!invite && mapSelect(region, setRegion)}
            <label>Room code<input value={code} maxLength={12} spellCheck={false}
              onChange={(e) => setCode(e.target.value.trim().toUpperCase())} /></label>
            <div className="onlineActions">
              {!invite && <button className="launch" value="create" disabled={busy || status === "reconnecting"}>Create private room</button>}
              <button className={invite ? "launch" : ""} value="join" disabled={busy || status === "reconnecting"}>Join room</button>
            </div>
            {status === "connecting" && <p role="status">Connecting…</p>}
          </form>
        ) : (
          <>
            <div className="pitCode">
              <strong aria-label="Room code">{room.code}</strong>
              <button disabled={!link} onClick={async () => {
                try { await navigator.clipboard.writeText(link); setNotice("Invitation copied."); }
                catch { setNotice("Select the invitation link below to copy it."); }
              }}>Copy invitation link</button>
            </div>
            {!link && <p>Invitation links require an HTTPS game address.</p>}
            {link && <input className="inviteLink" aria-label="Invitation link" readOnly value={link} onFocus={(e) => e.target.select()} />}
            {localLink && <p className="onlineNote">Local test link. Everyone joining needs access to this server.</p>}
            {notice && <p role="status">{notice}</p>}
            <h3>Drivers <span>{room.players.length}/{room.settings.capacity}</span></h3>
            <ul className="pitRoster">
              {room.players.map((p) => (
                <li key={p.id}>
                  <span className="paintChip" style={{ background: p.paint }} aria-hidden="true" />
                  <div><strong>{p.name}{p.id === id ? " (you)" : ""}</strong>
                    <small>{cars.find((c) => c.id === p.car)?.name}{p.id === room.host ? " · Host" : ""}</small></div>
                  <span className={p.connected && p.ready ? "raceReady" : ""}>{!p.connected ? "Disconnected" : p.ready ? "Ready" : "Preparing"}</span>
                  {host && p.id !== id && <button aria-label={`Remove ${p.name}`} disabled={disabled} onClick={() => command("remove", { id: p.id })}>Remove</button>}
                </li>
              ))}
            </ul>
            {carSelect(self.car, (value) => command("car", { car: value }), disabled || room.phase !== "lobby")}
            <label>Mode<strong>Free Roam</strong></label>
            {host ? <fieldset disabled={disabled || room.phase !== "lobby"}>
              {mapSelect(room.settings.region, (value) => setting("region", value))}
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
            </fieldset> : <label>Map<strong>{regions.find((r) => r.id === room.settings.region)?.name}</strong></label>}
            <div className="onlineActions">
              {room.phase === "driving" ? <button className="launch" onClick={onResume}>Resume driving</button> : <button className={!host ? "launch" : ""} disabled={disabled}
                onClick={() => command("ready", { ready: !self.ready })}>{self.ready ? "Cancel ready" : "Ready up"}</button>}
              {host && (room.phase === "lobby"
                ? <button className="launch" disabled={disabled || !ready} onClick={() => command("start")}>Start session</button>
                : <button disabled={disabled} onClick={() => command("lobby")}>Return everyone to lobby</button>)}
              <button disabled={busy} onClick={() => command("leave")}>Leave room</button>
            </div>
            {host && room.phase === "lobby" && !ready && <p className="onlineNote">Two or more connected drivers must be ready to start.</p>}
          </>
        )}
      </article>
    </section>
  );
}
