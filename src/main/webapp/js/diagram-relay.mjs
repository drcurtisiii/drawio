// Agent relay, tab side (1.26.69). While the user has AI switched on, this tab holds ONE WebSocket
// to the site's own Worker (cloudflare/relay.mjs). An agent that can only make HTTPS requests posts
// a command there with this tab's session code; the Worker passes it down this socket, the tab
// runs it through window.DiagramAgent.execute (the single command handler) and sends the
// handler's actual answer back.
//
// Nothing polls and the host stores nothing: recent results are kept HERE, in the tab, so an agent
// that stopped waiting can still collect one. A reload, or switching AI off, ends the session and
// the code stops working.
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const OWNER_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const PART = 200_000;                  // characters per WebSocket frame; matches cloudflare/relay.mjs
const MAX_BYTES = 8 * 1024 * 1024;     // one result
const PING_MS = 50_000, PONG_MS = 20_000;
const LIFE_MS = 24 * 60 * 60 * 1000;   // listening ends a day after the last command
const KEEP_RESULTS = 25;

const random = (length, chars) => [...crypto.getRandomValues(new Uint8Array(length))].map((b) => chars[b % chars.length]).join("");

export function frames(text) {
  if (text.length <= PART) return [text];
  const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const cuts = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + PART);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1; // never split a surrogate pair
    cuts.push(text.slice(at, end));
    at = end;
  }
  return cuts.map((d, i) => JSON.stringify({ t: "part", k: key, i, n: cuts.length, d }));
}
export function createAssembler() {
  const open = new Map();
  return (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return null; }
    if (!m || m.t !== "part") return m;
    const entry = open.get(m.k) || { parts: [], n: m.n };
    entry.parts[m.i] = String(m.d);
    open.set(m.k, entry);
    if (entry.parts.filter((p) => p !== undefined).length < entry.n) return null;
    open.delete(m.k);
    try { return JSON.parse(entry.parts.join("")); } catch { return null; }
  };
}

// The Worker that serves this page is the relay. A dev server on localhost may point elsewhere.
function defaultBase() {
  let override = null;
  try { if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) override = localStorage.getItem("clfDiagrams.relay.base"); } catch { /* private window */ }
  return (override || location.origin).replace(/^http/, "ws");
}

const REFUSED = {
  4400: "The session request was malformed.",
  4401: "Sign in to CLF Diagrams with the passcode in this browser first; a shared link cannot start an AI session.",
  4403: "This page's address may not start an AI session.",
  4409: "Another window is already using this session code.",
};

export function createRelayClient({ execute = (command, requestId) => window.DiagramAgent.execute(command, requestId), onChange = () => {}, WebSocketImpl = globalThis.WebSocket, base = defaultBase(), timers = globalThis } = {}) {
  const state = { on: false, status: "off", detail: "", code: null, commands: 0 };
  let owner = null, ws = null, run = 0, pingTimer = null, pongTimer = null, retryTimer = null, lifeTimer = null, delay = 2000;
  let chain = Promise.resolve();
  const jobs = new Map(); // commandId -> { state: "running" | "done", action, outcome, waiters: [] }
  let assemble = createAssembler();

  const set = (status, detail = "") => { if (state.status === status && state.detail === detail) return; state.status = status; state.detail = detail; onChange({ ...state }); };
  const send = (message) => { if (!ws || ws.readyState !== 1) return false; try { for (const frame of frames(JSON.stringify(message))) ws.send(frame); return true; } catch { return false; } };
  const reply = (id, body) => send({ t: "reply", id, body });
  const running = () => [...jobs].filter(([, job]) => job.state === "running").map(([id, job]) => ({ commandId: id, action: job.action }));
  const touchLife = () => { timers.clearTimeout(lifeTimer); lifeTimer = timers.setTimeout(() => stop("expired"), LIFE_MS); };

  // A result too large to carry is replaced by a note; the command itself still ran.
  const fit = (outcome) => {
    let size = 0;
    try { size = JSON.stringify(outcome).length; } catch { return { ok: false, error: "The command ran in the app, but its result could not be turned into JSON. Read the state to see its effect." }; }
    if (size <= MAX_BYTES) return outcome;
    const note = `Result omitted: it was about ${(size / 1048576).toFixed(1)} MB, above the ${MAX_BYTES / 1048576} MB a reply can carry. The command finished with ok=${outcome.ok ? "true" : "false"}; read narrower state (status, list_layers) to see its effect.`;
    return outcome.ok ? { ok: true, result: { tooLarge: true, note } } : { ok: false, error: `${note} Original error (truncated): ${String(outcome.error || "").slice(0, 2000)}` };
  };

  function runCommand(m) {
    const job = { state: "running", action: m.action, outcome: null, waiters: [] };
    jobs.set(m.id, job);
    touchLife();
    // Commands run one at a time, in the order they arrive, so two edits never interleave.
    chain = chain.then(async () => {
      if (state.on) set("working", m.action);
      let outcome;
      try {
        const result = await execute({ action: m.action, input: m.input || {} }, m.requestId || null);
        outcome = { ok: true, result: result === undefined ? null : result };
      } catch (error) {
        // The handler's own error goes back as an error; it is never turned into a success.
        outcome = { ok: false, error: String(error?.message || error) };
      }
      job.outcome = fit(outcome);
      job.state = "done";
      state.commands += 1;
      reply(m.id, job.outcome);
      for (const waiter of job.waiters.splice(0)) waiter();
      const done = [...jobs].filter(([, j]) => j.state === "done");
      for (const [id] of done.slice(0, Math.max(0, done.length - KEEP_RESULTS))) jobs.delete(id);
      if (state.on && !running().length) set(ws?.readyState === 1 ? "listening" : "connecting");
    });
  }

  function answerResult(m) {
    const job = jobs.get(m.commandId);
    if (!job) return reply(m.id, { state: "unknown" });
    if (job.state === "done") return reply(m.id, { state: "done", outcome: job.outcome });
    let settled = false;
    const finish = () => { if (settled) return; settled = true; timers.clearTimeout(timer); reply(m.id, job.state === "done" ? { state: "done", outcome: job.outcome } : { state: "running" }); };
    const timer = timers.setTimeout(finish, Math.max(0, Number(m.waitMs) || 0));
    job.waiters.push(finish);
  }

  function onMessage(event) {
    if (event.data === "pong") { timers.clearTimeout(pongTimer); pongTimer = null; return; }
    if (typeof event.data !== "string") return;
    const m = assemble(event.data);
    if (!m || !m.id) return;
    if (m.t === "cmd") runCommand(m);
    else if (m.t === "result") answerResult(m);
    else if (m.t === "status") reply(m.id, { app: "CLF Diagrams", title: document.title, version: (/v(\d+\.\d+\.\d+)/.exec(document.title) || [])[1] || "", running: running(), commandsRun: state.commands, visible: document.visibilityState === "visible" });
  }

  function connect(token) {
    if (token !== run) return;
    set(running().length ? "working" : "connecting", state.detail);
    let socket;
    try { socket = new WebSocketImpl(`${base}/api/agent/session/${state.code}/tab`, ["lw-relay", `owner.${owner}`]); }
    catch (error) { set("unreachable", String(error?.message || error)); return; }
    ws = socket;
    assemble = createAssembler();
    socket.onopen = () => {
      if (token !== run) return;
      delay = 2000;
      set(running().length ? "working" : "listening");
      pingTimer = timers.setInterval(() => {
        if (socket.readyState !== 1) return;
        try { socket.send("ping"); } catch { return; }
        if (!pongTimer) pongTimer = timers.setTimeout(() => { pongTimer = null; try { socket.close(); } catch { /* gone */ } }, PONG_MS);
      }, PING_MS);
    };
    socket.onmessage = onMessage;
    socket.onclose = (event) => {
      timers.clearInterval(pingTimer); timers.clearTimeout(pongTimer); pingTimer = pongTimer = null;
      if (token !== run) return;
      if (REFUSED[event.code]) { stop("refused", REFUSED[event.code]); return; }
      // The network dropped or the Worker restarted: dial again; the code stays the same.
      set("unreachable", "Reconnecting…");
      retryTimer = timers.setTimeout(() => connect(token), delay);
      delay = Math.min(30_000, Math.round(delay * 1.6));
    };
    socket.onerror = () => { /* onclose follows */ };
  }

  function begin() {
    if (state.on) return state.code;
    state.on = true; state.code = random(16, CODE_CHARS); owner = random(32, OWNER_CHARS); state.commands = 0;
    run += 1; delay = 2000;
    touchLife();
    onChange({ ...state });
    connect(run);
    return state.code;
  }
  function stop(reason = "off", detail = "") {
    if (!state.on) return;
    state.on = false; run += 1;
    timers.clearTimeout(retryTimer); timers.clearTimeout(lifeTimer); timers.clearInterval(pingTimer); timers.clearTimeout(pongTimer);
    try { ws?.close(1000, "stopped"); } catch { /* gone */ }
    ws = null; state.code = null; owner = null; jobs.clear();
    set(reason === "off" ? "off" : reason, detail);
    if (reason !== "off") onChange({ ...state });
  }
  return { begin, stop: () => stop("off"), get state() { return { ...state }; } };
}
