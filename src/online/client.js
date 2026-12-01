import { roomCode, version } from "./protocol.js";

const key = "hv-private-room";
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

export function invitation(code) {
  if (location.protocol !== "https:" && !loopback) return "";
  return new URL("/join/" + code, location.origin).href;
}

export function createOnlineClient(update) {
  let socket, timer, timeout, pending, attempt = 0, disposed = false;
  let room = null, id = null, credential = null, status = "idle", error = "", notice = "", race = null;
  const listeners = new Set(), eventListeners = new Set();
  const fire = (event) => { for (const f of eventListeners) f(event); };
  const state = () => ({ room, id, status, error, notice, race, busy: Boolean(pending) });
  const notify = () => update(state());
  function remember(next) {
    credential = next;
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch {}
  }
  function reset(message = "") {
    clearTimeout(timer);
    clearTimeout(timeout);
    pending = room = id = race = null;
    notice = "";
    remember(null);
    status = "idle";
    error = message;
    notify();
  }
  function connect() {
    clearTimeout(timer);
    const url = import.meta.env.VITE_MULTIPLAYER_URL ||
      (loopback && location.protocol === "http:" ? "ws://127.0.0.1:4190/multiplayer" : "");
    if (!url || (location.protocol === "https:" && !url.startsWith("wss://"))) {
      return reset("Online play requires a configured secure multiplayer server.");
    }
    try { socket = new WebSocket(url); } catch { return reset("The multiplayer server address is invalid."); }
    const ws = socket;
    status = credential ? "reconnecting" : "connecting";
    notify();
    timeout = setTimeout(() => ws.close(), 6000);
    ws.onopen = () => ws.send(JSON.stringify({ type: "hello", version }));
    ws.onmessage = ({ data }) => {
      if (socket !== ws || disposed) return;
      const m = JSON.parse(data);
      switch (m.type) {
        case "hello":
          ws.send(JSON.stringify(credential ? { type: "resume", ...credential } : pending));
          break;
        case "joined":
          clearTimeout(timeout);
          attempt = 0;
          pending = null;
          id = m.id;
          status = "connected";
          error = "";
          remember({ code: m.code, token: m.token });
          break;
        case "room":
          // The server sends the countdown as time remaining; keep a local deadline.
          room = { ...m, startsAt: m.countdown == null ? null : performance.now() + m.countdown };
          if (m.phase !== "driving") race = null;
          notify();
          break;
        case "race": {
          // Server times are relative; turn them into local deadlines (performance.now()).
          const at = performance.now();
          // A new run clears the held item; otherwise it carries over between updates.
          const keep = race?.run === m.run ? { item: race.item } : { item: null };
          race = { ...m, ...keep, goAt: m.goIn == null ? null : at + m.goIn, closeAt: m.closeIn == null ? null : at + m.closeIn,
            clockAt: at };
          notify();
          break;
        }
        case "item":
          if (race?.run === m.run) { race = { ...race, item: m.item }; fire({ type: "item", item: m.item }); notify(); }
          break;
        case "coins":
          fire({ type: "coins", coins: m.coins, gained: m.gained });
          break;
        case "effect":
          if (race?.run === m.run) {
            if (m.id === id) race = { ...race, item: null };
            fire({ type: "effect", id: m.id, item: m.item, ms: m.ms, self: m.id === id });
            notify();
          }
          break;
        case "gate":
          if (race?.run === m.run) {
            const mine = race.standings?.find((r) => r.id === id);
            if (mine) { mine.next = m.next; mine.lap = m.lap; }
            notify();
          }
          break;
        case "notice":
          notice = m.message;
          notify();
          break;
        case "poses":
          if (room?.phase === "driving" && m.run === room.run) {
            for (const receive of listeners) receive(m.states);
          }
          break;
        case "left":
          reset(m.message);
          ws.close();
          break;
        case "error":
          if (status === "connected" && !pending) { error = m.message; notify(); }
          else { reset(m.message); ws.close(); }
          break;
      }
    };
    ws.onclose = ({ code }) => {
      clearTimeout(timeout);
      if (socket !== ws || disposed) return;
      socket = null;
      if (code === 4002) return reset("This session resumed in another tab.");
      if (pending?.type === "leave") return reset();
      if (credential && attempt < 12) {
        status = "reconnecting";
        notify();
        timer = setTimeout(connect, Math.min(4000, 400 * 2 ** attempt++));
      } else if (status !== "idle") {
        reset("Could not reach the multiplayer server. Check your connection and try again.");
      }
    };
  }
  function send(message) {
    if (status !== "connected" || socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 8192) return false;
    socket.send(JSON.stringify(message));
    return true;
  }
  return {
    state,
    restore(invite) {
      try {
        const saved = JSON.parse(sessionStorage.getItem(key));
        if (roomCode.test(saved?.code) && (!invite || invite === saved.code) && typeof saved.token === "string") {
          credential = saved;
          connect();
        }
      } catch {}
    },
    enter(message) {
      if (pending || credential) return;
      error = "";
      pending = message;
      connect();
    },
    command(message) {
      if (message.type === "leave") {
        if (!send(message)) {
          reset();
          socket?.close();
        } else {
          pending = message;
          notify();
        }
        return;
      }
      if (!send(message)) error = "The server connection is unavailable. Try again shortly.";
      else error = "";
      notify();
    },
    pose(run, pose) { send({ type: "pose", run, pose }); },
    subscribe(receive) { listeners.add(receive); return () => listeners.delete(receive); },
    /** Race events: item, coins, effect. */
    onEvent(listener) { eventListeners.add(listener); return () => eventListeners.delete(listener); },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      clearTimeout(timeout);
      socket?.close();
      listeners.clear();
      eventListeners.clear();
    },
  };
}
