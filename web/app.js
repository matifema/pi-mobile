// pi mobile — client for a pi RPC session over a tailnet.
// Plain ES module, no build step, no dependencies.

import { contextBreakdown } from "./context.js";
import { renderMarkdown } from "./markdown.js";
import { joinUploads, splitUploads } from "./uploads.js";

const $ = (id) => document.getElementById(id);
const prefs = window.piPrefs;
const app = $("app");
const thread = $("thread");
const transcript = $("transcript");
const input = $("input");
const composer = $("composer");
const sendBtn = $("sendBtn");
const stopBtn = $("stopBtn");
const attachBtn = $("attachBtn");
const attachList = $("attachments");
const queueList = $("queue");
const fleetEl = $("fleet");
const paletteEl = $("palette");
const sheetRoot = $("sheetRoot");
const toastsEl = $("toasts");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const viewer = $("viewer");
const viewerImg = $("viewerImg");
const banner = $("banner");
const bannerText = $("bannerText");

const params = new URLSearchParams(location.search);
const MOCK = params.get("mock") === "1";

const S = {
  mock: MOCK,
  messages: [],
  live: null,
  streaming: false,
  piRunning: true,
  connected: false,
  lastSeq: 0,
  state: {},
  stats: {},
  commands: [],
  models: [],
  thinkingLevels: [],
  queue: { steering: [], followUp: [] },
  dialogs: [],
  activeDialog: null,
  workspace: "",
  version: "",
  attachments: [],
  tools: new Map(),
  openTools: new Set(),
  openRuns: new Set(),
  fleet: new Map(),
  fleetTimer: 0,
  fleetRefreshAt: 0,
  extStatus: new Map(),
  sheet: null,
  pages: [],
  chats: null,
  sheetGen: 0,
  palette: { open: false, items: [], active: 0, query: "" },
  liveRoot: null,
  liveBlocks: new Map(),
  liveTimer: 0,
  liveAt: 0,
  nearBottom: true,
  loginShown: false,
  bootstrapRetries: 0,
  started: false,
  hiddenAt: 0,
  lastEventAt: 0,
};

const ICONS = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4L19 6.8"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  terminal: '<svg viewBox="0 0 24 24"><path d="m5 8 3.6 4L5 16"/><path d="M12 16h7"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M7 3.5h6.5L18 8v12.5H7z"/><path d="M13.5 3.5V8H18"/></svg>',
  pencil: '<svg viewBox="0 0 24 24"><path d="M4 20h4L20 8l-4-4L4 16z"/><path d="m14 6 4 4"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m15.5 15.5 4 4"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v7.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/></svg>',
  globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.4 2.2 3.6 5 3.6 8s-1.2 5.8-3.6 8c-2.4-2.2-3.6-5-3.6-8S9.6 6.2 12 4z"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.2l-1.8-5.6L4.5 10.8 10.2 9z"/></svg>',
  tool: '<svg viewBox="0 0 24 24"><path d="M14.5 6.5a3.5 3.5 0 0 0 4.7 4.7L13 17.4a2.4 2.4 0 1 1-3.4-3.4z"/><path d="m6 6 3 3"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8.5h3l1.5-2h7l1.5 2h3v10H4z"/><circle cx="12" cy="13.2" r="3"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.4"/><path d="m5 17 4.5-4.5L14 17l2.5-2.5L20 18"/></svg>',
  switch: '<svg viewBox="0 0 24 24"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 19V5.5M6.2 11.3 12 5.5l5.8 5.8"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="m14.5 5.5-6.5 6.5 6.5 6.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7M10.3 11v5M13.7 11v5"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M10.4 5.3L10.7 2.8L13.3 2.8L13.6 5.3L15.6 6.1L17.6 4.6L19.4 6.4L17.9 8.4L18.7 10.4L21.2 10.7L21.2 13.3L18.7 13.6L17.9 15.6L19.4 17.6L17.6 19.4L15.6 17.9L13.6 18.7L13.3 21.2L10.7 21.2L10.4 18.7L8.4 17.9L6.4 19.4L4.6 17.6L6.1 15.6L5.3 13.6L2.8 13.3L2.8 10.7L5.3 10.4L6.1 8.4L4.6 6.4L6.4 4.6L8.4 6.1z"/><circle cx="12" cy="12" r="2.9"/></svg>',
  chevron: '<svg viewBox="0 0 24 24"><path d="m9.5 6 6 6-6 6"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V7A2.5 2.5 0 0 0 13 4.5H7A2.5 2.5 0 0 0 4.5 7v6A2.5 2.5 0 0 0 7 15.5h1.5"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19 17h-7l-4.5 3.2V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v9.5"/><path d="m7.8 9.8 4.2 4.2 4.2-4.2"/><path d="M5.5 19h13"/></svg>',
};

const TOOL_ICONS = {
  bash: "terminal", terminal: "terminal", shell: "terminal", exec: "terminal",
  read: "file", write: "file", edit: "pencil", patch: "pencil",
  grep: "search", glob: "search", search: "search", find: "search",
  ls: "folder", list: "folder",
  webfetch: "globe", fetch: "globe", websearch: "globe", browse: "globe",
  task: "spark", agent: "spark", subagent: "spark",
};

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------- DOM utils
function h(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = String(value);
      else if (key === "html") node.innerHTML = value;
      else if (key === "dataset") {
        for (const [dk, dv] of Object.entries(value)) {
          if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
        }
      } else if (key === "style") node.setAttribute("style", value);
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === "aria") {
        for (const [ak, av] of Object.entries(value)) node.setAttribute(`aria-${ak}`, String(av));
      } else node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  appendAll(node, children);
  return node;
}

function appendAll(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

function basename(path) {
  if (!path) return "";
  return String(path).replace(/\/+$/, "").split("/").pop() || String(path);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isImageBlock(block) {
  return block && block.type === "image" && typeof block.data === "string";
}

function imageSrc(block) {
  if (block.data.startsWith("data:")) return block.data;
  return `data:${block.mimeType || "image/jpeg"};base64,${block.data}`;
}

function messageText(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter((block) => block && block.type === "text")
    .map((block) => block.text || "")
    .join("\n\n");
}

function messageImages(message) {
  if (!Array.isArray(message?.content)) return [];
  return message.content.filter(isImageBlock);
}

const ANSI_ESCAPE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/** Extension output is written for a terminal; strip its color codes before display. */
function plainText(value) {
  return String(value ?? "").replace(ANSI_ESCAPE, "");
}

function oneLine(value, max = 120) {
  return plainText(value).replace(/\s+/g, " ").trim().slice(0, max);
}

function formatTokens(count) {
  const n = Number(count);
  if (!Number.isFinite(n)) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(n));
}

function formatCost(cost) {
  const n = Number(cost);
  if (!Number.isFinite(n)) return "—";
  if (n === 0) return "$0";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

function formatDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1000) return `${Math.round(n)}ms`;
  if (n < 10_000) return `${(n / 1000).toFixed(1)}s`;
  return `${Math.round(n / 1000)}s`;
}

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n)) return "";
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} kB`;
  return `${n} B`;
}

function formatClock(timestamp) {
  const n = Number(timestamp);
  if (!Number.isFinite(n)) return "";
  return new Date(n).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function relativeTime(timestamp) {
  const n = Number(timestamp);
  if (!Number.isFinite(n)) return "";
  const diff = Date.now() - n;
  if (diff < 45_000) return "just now";
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))}m ago`;
  if (diff < 86_400_000) return `${Math.max(1, Math.round(diff / 3_600_000))}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.max(1, Math.round(diff / 86_400_000))}d ago`;
  return new Date(n).toLocaleDateString([], { month: "short", day: "numeric" });
}

// --------------------------------------------------------------------- HTTP
async function api(method, path, body) {
  if (S.mock) return mockApi(method, path, body);
  const init = { method, credentials: "same-origin", headers: {} };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, "network unavailable");
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message = data && typeof data.error === "string" ? data.error : res.statusText || "request failed";
    throw new ApiError(res.status, message);
  }
  return data;
}

async function refreshHealth() {
  try {
    const res = await fetch("/healthz", { credentials: "same-origin" });
    if (!res.ok) return;
    const data = await res.json();
    if (typeof data.piRunning === "boolean" && data.piRunning !== S.piRunning) {
      S.piRunning = data.piRunning;
      renderStatus();
      updateSendState();
    }
  } catch {
    // healthz is advisory; bootstrap already carries the useful state
  }
}

let bootstrapTicket = 0;
let bootstrapApplied = 0;

async function refreshBootstrap({ quiet = false, keepLive = false } = {}) {
  // Overlapping refreshes (resume + `open` + `agent_settled`) can land out of order; the newest
  // request wins so an older response cannot overwrite fresher state or regress `lastSeq`.
  const ticket = ++bootstrapTicket;
  try {
    const data = await api("GET", "/api/bootstrap");
    if (ticket < bootstrapApplied) return true;
    bootstrapApplied = ticket;
    applyBootstrap(data, { keepLive });
    void refreshHealth();
    hideBanner();
    // A child that is still loading extensions answers with empty commands/models.
    const ready = Boolean(S.state.model) && S.models.length > 0 && S.commands.length > 0;
    if (!ready && !S.mock && !S.streaming && S.bootstrapRetries < 6) {
      S.bootstrapRetries += 1;
      window.setTimeout(() => {
        if (S.piRunning && !S.streaming) refreshBootstrap({ quiet: true });
      }, 1500);
    } else if (ready) {
      S.bootstrapRetries = 0;
    }
    return true;
  } catch (error) {
    if (error.status === 401) {
      showLogin();
      return false;
    }
    if (!quiet) showBanner("offline — retrying");
    return false;
  }
}

function hydrateTools(messages, { preserve = false } = {}) {
  // Tool cards read their output from `S.tools`, which live events fill in. A fresh bootstrap
  // (reload, resume) only has the persisted `toolResult` messages, so rebuild the map from them —
  // otherwise every historical tool renders as `pending` with an empty body.
  const next = preserve ? new Map(S.tools) : new Map();
  for (const message of messages) {
    if (!message || message.role !== "toolResult" || !message.toolCallId) continue;
    const { text, images } = contentParts(message.content);
    const existing = next.get(message.toolCallId) || {};
    next.set(message.toolCallId, {
      ...existing,
      status: message.isError ? "error" : "done",
      output: text || existing.output || "",
      images: images.length ? images : existing.images || [],
      details: message.details ?? existing.details,
      durationMs: existing.durationMs ?? null,
    });
  }
  S.tools = next;
}

function applyBootstrap(data, { keepLive = false } = {}) {
  if (!data) return;
  const previousSession = S.state.sessionFile;
  const nextSession = data.state?.sessionFile;
  if (previousSession && nextSession && previousSession !== nextSession) {
    S.tools.clear();
    S.openTools.clear();
    S.openRuns.clear();
    S.fleet.clear();
  }
  S.state = { ...S.state, ...(data.state || {}) };
  if (data.stats) S.stats = data.stats;
  if (Array.isArray(data.commands)) S.commands = data.commands;
  if (Array.isArray(data.models) && data.models.length) S.models = data.models;
  if (Array.isArray(data.thinkingLevels) && data.thinkingLevels.length) S.thinkingLevels = data.thinkingLevels;
  if (data.queue) S.queue = { steering: data.queue.steering || [], followUp: data.queue.followUp || [] };
  if (Array.isArray(data.dialogs)) {
    S.dialogs = data.dialogs.map(normalizeDialog);
    if (S.activeDialog && !S.dialogs.some((dialog) => dialog.id === S.activeDialog)) {
      S.activeDialog = null;
      if (S.sheet?.dialog) closeSheet();
    }
  }
  if (typeof data.workspace === "string" && data.workspace) S.workspace = data.workspace;
  if (data.version) S.version = data.version;
  if (Number.isFinite(Number(data.lastSeq))) S.lastSeq = Number(data.lastSeq);

  // A degraded bootstrap may omit messages; never blank an existing transcript.
  const incoming = Array.isArray(data.messages)
    ? data.messages.filter((message) => message && message.role !== "system")
    : S.messages.filter((message) => !message._optimistic);
  const optimistic = S.messages.filter(
    (message) =>
      message._optimistic &&
      !incoming.some(
        (candidate) =>
          candidate.role === "user" &&
          messageText(candidate).trim() === messageText(message).trim() &&
          messageImages(candidate).length === messageImages(message).length
      )
  );
  S.messages = [...incoming, ...optimistic];
  hydrateTools(S.messages, { preserve: keepLive || S.streaming });
  hydrateFleet();
  // A resume refresh during a live turn must not erase deltas already on screen; pi still says
  // it is streaming, so keep the partial and let the reconnected stream finish it.
  if (!(keepLive && S.live && data.state?.isStreaming)) S.live = null;
  S.streaming = Boolean(S.state.isStreaming);
  S.piRunning = true;
  renderAll();
  queueDialogs();
}

// ------------------------------------------------------------------ boot
let bound = false;
function bindUI() {
  if (bound) return;
  bound = true;
  $("sessionBtn").addEventListener("click", openChatsPage);
  $("pageRoot").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closePages();
  });
  applyEnterKey();
  $("modelBtn").addEventListener("click", openModelSheet);
  $("ctxBtn").addEventListener("click", openContextSheet);
  $("newBtn").addEventListener("click", newChat);
  $("emptyFolder").addEventListener("click", openFolderSheet);
  $("emptyChats").addEventListener("click", openChatsPage);
  $("emptyCommands").addEventListener("click", () => {
    if (!input.value) input.value = "/";
    input.focus({ preventScroll: true });
    updateSendState();
    updatePaletteFromInput();
  });
  $("thinkingBtn").addEventListener("click", openThinkingSheet);
  $("bannerRetry").addEventListener("click", () => {
    refreshBootstrap().then((ok) => ok && connectSSE());
  });

  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    sendDraft();
  });
  stopBtn.addEventListener("click", abortRun);
  attachBtn.addEventListener("click", openAttachSheet);

  input.addEventListener("input", () => {
    autosize();
    updateSendState();
    updatePaletteFromInput();
  });
  input.addEventListener("keydown", onComposerKey);
  input.addEventListener("focus", () => {
    updatePaletteFromInput();
    window.setTimeout(() => {
      syncViewport();
      scrollToBottom(true);
    }, 260);
  });
  input.addEventListener("blur", () => window.setTimeout(syncViewport, 120));

  transcript.addEventListener("scroll", () => {
    S.nearBottom = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 140;
    updateJump();
  }, { passive: true });
  $("jumpBtn").addEventListener("click", () => {
    S.nearBottom = true;
    transcript.scrollTo({ top: transcript.scrollHeight, behavior: reducedMotion.matches ? "auto" : "smooth" });
    updateJump();
  });

  transcript.addEventListener("click", onTranscriptClick);
  viewer.addEventListener("click", (event) => {
    if (event.target === viewer) closeViewer();
  });
  $("viewerClose").addEventListener("click", closeViewer);

  document.addEventListener("keydown", onGlobalKey);
  window.addEventListener("paste", onPaste);
  window.addEventListener("resize", () => {
    autosize();
    syncViewport();
  });
  window.addEventListener("online", () => {
    showBanner("reconnecting…");
    resumeStream({ force: true });
  });
  window.addEventListener("offline", () => showBanner("offline"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resumeStream();
    else noteHidden();
  });
  window.addEventListener("pagehide", noteHidden);
  // A bfcache restore brings the old DOM and a dead stream back; a normal load is handled by start().
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) resumeStream({ force: true });
  });
  window.addEventListener("focus", () => resumeStream());

  initDragDrop();
  initFileInputs();
  initViewportTracking();
  initDockTracking();
  autosize();
  updateSendState();
}

async function start() {
  bindUI();
  if (S.mock) {
    initMock();
    S.started = true;
    return;
  }
  registerServiceWorker();
  const ok = await refreshBootstrap();
  if (ok) connectSSE();
  // Set last: `pageshow` fires during the first bootstrap and must not double-open the stream.
  S.started = true;
  if (!ok && !S.loginShown) window.setTimeout(start, 4000);
}

// --------------------------------------------------------------- rendering
function renderAll() {
  renderHeader();
  renderStatus();
  renderTranscript();
  renderFleet();
  renderQueue();
  renderAttachments();
  updateSendState();
}

/** The chat's own name, or what was asked first: the same title the chat list shows. */
function sessionTitle() {
  if (S.state.sessionName) return S.state.sessionName;
  for (const message of S.messages) {
    if (message.role !== "user" || isSyntheticUserMessage(message)) continue;
    const { text, paths } = splitUploads(messageText(message));
    const title = `${text.replace(/<skill name="([^"]*)"[\s\S]*?<\/skill>/g, "/$1 ")} ${paths.map(basename).join(", ")}`
      .replace(/(\*\*|__|`)/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (title) return title.slice(0, 80);
  }
  return "New chat";
}

function workspaceShort() {
  if (!S.workspace) return "no workspace";
  const path = shortPath(S.workspace);
  // The end of a long path is the part that says where you are.
  return path.length > 34 ? `…/${path.split("/").slice(-2).join("/")}` : path;
}

/** `/home/mat/x` → `~/x`, so long paths fit a phone's sheet header. */
function shortPath(path) {
  if (!path) return "";
  const short = String(path).replace(/^\/(home|Users)\/[^/]+/, "~");
  return short || "/";
}

function currentModel() {
  return S.state.model || (S.models.length ? S.models[0] : null);
}

function modelLabel() {
  const model = currentModel();
  if (!model) return "—";
  return model.name || model.id || model.modelId || "model";
}

function modelFull() {
  const model = currentModel();
  if (!model) return "";
  return [model.provider, model.id || model.modelId].filter(Boolean).join("/");
}

function contextPercent() {
  const usage = S.stats.contextUsage || {};
  // pi reports `percent: null` right after compaction; Number(null) would render a full ring at 0%.
  if (usage.percent !== null && usage.percent !== undefined && Number.isFinite(Number(usage.percent))) {
    return clamp(Number(usage.percent), 0, 100);
  }
  const tokens = Number(usage.tokens);
  const window = Number(usage.contextWindow);
  if (Number.isFinite(tokens) && Number.isFinite(window) && window > 0) return clamp((tokens / window) * 100, 0, 100);
  return null;
}

function renderHeader() {
  const title = sessionTitle();
  $("sessionName").textContent = title;
  $("emptyPath").textContent = S.workspace ? workspaceShort() : "your home folder";
  document.title = `${title} · pi mobile`;

  const chip = $("modelBtn");
  chip.textContent = modelLabel();
  chip.title = modelFull() || "Choose model";

  const pct = contextPercent();
  const circumference = 56.55;
  const ring = $("ctxBtn");
  const fill = $("ringFill");
  const offset = pct === null ? circumference : circumference * (1 - pct / 100);
  fill.style.strokeDashoffset = String(offset);
  $("ctxPct").textContent = pct === null ? "" : `${Math.round(pct)}%`;
  ring.dataset.level = pct !== null && pct >= 90 ? "high" : "normal";
  ring.setAttribute("aria-label", pct === null ? "Context usage unknown" : `Context ${Math.round(pct)}% used`);
  S.pages.at(-1)?.update?.();
}

function renderStatus() {
  const state = !S.piRunning ? "offline" : S.streaming ? "streaming" : "idle";
  app.dataset.state = state;
  $("waiting").hidden = state !== "streaming";
  // Announced to screen readers; sighted users get the logo and the subtitle.
  $("stateBtn").textContent = state;
  $("sessionSub").textContent = state === "offline" ? "pi is offline" : state === "streaming" ? "Working…" : workspaceShort();

  const level = S.state.thinkingLevel;
  const thinkingBtn = $("thinkingBtn");
  thinkingBtn.textContent = !level ? "Thinking" : level === "off" ? "No thinking" : `Think ${thinkingName(level).toLowerCase()}`;
  thinkingBtn.setAttribute("aria-label", `Thinking level: ${level || "unknown"}`);

  const ext = $("extStatus");
  const entries = [...S.extStatus.values()].filter(Boolean);
  ext.textContent = entries.join("   ");
  ext.hidden = entries.length === 0;
  S.pages.at(-1)?.update?.();
}

function renderTranscript() {
  const previousScroll = transcript.scrollTop;
  thread.textContent = "";
  S.liveRoot = null;
  S.liveBlocks.clear();

  const visible = S.messages.filter((message) => message && message.role !== "system" && !isSyntheticUserMessage(message));
  const empty = visible.length === 0 && !S.live;
  $("empty").hidden = !empty;
  transcript.classList.toggle("is-empty", empty);

  for (const segment of segmentMessages(visible)) {
    if (segment.group) appendRunGroup(thread, segment);
    else appendMessage(thread, segment.messages[0]);
  }
  if (S.live) syncLive();

  if (S.nearBottom) {
    transcript.scrollTop = transcript.scrollHeight;
  } else {
    transcript.scrollTop = previousScroll;
  }
  updateJump();
}

function isSilentAssistant(message) {
  if (!message || message.role !== "assistant") return false;
  const content = Array.isArray(message.content) ? message.content : [];
  if (!content.length) return false;
  return content.every((block) => block && (block.type === "thinking" || block.type === "toolCall"));
}

// A "run" is consecutive assistant messages that only think and call tools, plus their results.
// When the agent has not spoken yet, all of that collapses into one line.
function segmentMessages(messages) {
  const segments = [];
  let index = 0;
  while (index < messages.length) {
    const message = messages[index];
    if (!isSilentAssistant(message)) {
      segments.push({ group: false, messages: [message] });
      index += 1;
      continue;
    }
    let end = index;
    while (end < messages.length) {
      const next = messages[end];
      if (isSilentAssistant(next) || next.role === "toolResult") end += 1;
      else break;
    }
    const slice = messages.slice(index, end);
    segments.push({
      group: true,
      messages: slice,
      key: `${slice[0].id || slice[0].timestamp || index}`,
    });
    index = end;
  }
  return segments;
}

function countedRun(segment) {
  let thoughts = 0;
  let tools = 0;
  for (const message of segment.messages) {
    if (message.role !== "assistant") continue;
    for (const block of Array.isArray(message.content) ? message.content : []) {
      if (!block) continue;
      if (block.type === "thinking") thoughts += 1;
      else if (block.type === "toolCall") tools += 1;
    }
  }
  return { thoughts, tools };
}

function updateRunGroup(group) {
  const tools = group.querySelectorAll(".tool").length;
  const running = group.querySelectorAll('.tool[data-status="running"], .tool[data-status="pending"]').length;
  const failed = group.querySelectorAll('.tool[data-status="error"]').length;
  const thoughts = Number(group.dataset.thoughts || 0);
  const parts = [];
  if (thoughts) parts.push(`thought ${thoughts} ${thoughts === 1 ? "time" : "times"}`);
  if (tools) parts.push(`used ${tools} ${tools === 1 ? "tool" : "tools"}`);
  if (failed) parts.push(`${failed} failed`);
  if (running) parts.push(`${running} running`);
  group.dataset.status = running ? "running" : failed ? "error" : "done";
  const summary = group.querySelector(".run-summary");
  if (summary) summary.textContent = parts.join(", ") || "activity";
}

function refreshRunGroup(node) {
  const group = node.closest(".run-group");
  if (group) updateRunGroup(group);
}

function appendRunGroup(parent, segment) {
  const thoughts = countedRun(segment).thoughts;
  const group = h("details", { class: "run-group", dataset: { thoughts: String(thoughts) } });
  const summary = h("summary", { class: "run-summary" });
  const body = h("div", { class: "run-body" });
  group.append(summary, body);
  parent.append(group);

  for (const message of segment.messages) {
    if (message.role === "assistant") {
      for (const block of Array.isArray(message.content) ? message.content : []) {
        const el = renderContentBlock(block, message.usage?.reasoning);
        if (el) body.append(el);
      }
    } else {
      appendMessage(body, message);
    }
  }

  // Collapsed by default, including while tools run: the one-line summary already reports
  // "used 3 tools · 1 running" and stays live, so the phone keeps showing the conversation
  // instead of a wall of output. Only a deliberate tap opens the run.
  group.open = S.openRuns.has(segment.key);
  const remember = () =>
    setTimeout(() => {
      if (group.open) S.openRuns.add(segment.key);
      else S.openRuns.delete(segment.key);
    }, 0);
  summary.addEventListener("click", remember);
  summary.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") remember();
  });
  updateRunGroup(group);
}

function isSyntheticUserMessage(message) {
  if (!message || message.role !== "user") return false;
  // pi-subagents wakes an idle parent with this prompt; it is internal, not typed by the user.
  return messageText(message).trim().startsWith("Inspect subagent updates above.");
}

function appendMessage(parent, message) {
  if (message.role === "toolResult") {
    if (applyToolResult(message)) return;
    parent.append(renderOrphanToolResult(message));
    return;
  }
  const node = renderMessage(message);
  if (node) parent.append(node);
}

function renderMessage(message) {
  switch (message.role) {
    case "user":
      return renderUserMessage(message);
    case "assistant":
      return renderAssistantMessage(message);
    case "bashExecution":
      return renderBashExecution(message);
    case "custom":
      return renderCustomMessage(message);
    case "compactionSummary":
      return renderCompactionSummary(message);
    case "branchSummary":
      return renderBranchSummary(message);
    default: {
      const text = messageText(message);
      if (!text) return null;
      return h(
        "div",
        { class: "notice" },
        h("span", { class: "notice-tag", text: message.role || "message" }),
        h("div", { class: "prose", html: renderMarkdown(text) })
      );
    }
  }
}

function copyButton(getText) {
  const button = h("button", { class: "msg-copy", type: "button", "aria-label": "Copy message", html: ICONS.copy });
  let timer = 0;
  button.addEventListener("click", async () => {
    if (!(await copyText(getText()))) return;
    button.innerHTML = ICONS.check;
    button.dataset.copied = "true";
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      button.innerHTML = ICONS.copy;
      button.dataset.copied = "false";
    }, 1300);
  });
  return button;
}

function footMeta(message) {
  const foot = h("div", { class: "msg-foot" });
  const assistant = message.role === "assistant";
  if (messageText(message).trim()) foot.append(copyButton(() => messageText(message)));
  const clock = formatClock(message.timestamp);
  if (clock) foot.append(h("span", { text: clock }));
  if (assistant && message.usage?.totalTokens) {
    foot.append(h("span", { text: `${formatTokens(message.usage.totalTokens)} tokens` }));
  }
  // The composer already names the current model; only a different one is worth repeating.
  const current = currentModel();
  if (assistant && message.model && message.model !== (current?.id || current?.modelId)) {
    foot.append(h("span", { class: "foot-model", text: message.model }));
  }
  if (assistant && message.stopReason === "aborted") foot.append(h("span", { text: "Stopped" }));
  if (assistant && message.stopReason === "length") foot.append(h("span", { text: "Cut off at the length limit" }));
  return foot;
}

function renderUserMessage(message) {
  const node = h("article", { class: "msg msg-user" });
  const images = messageImages(message);
  if (images.length) node.append(h("div", { class: "user-images" }, images.map((image) => imageThumb(image, 72))));
  const { text, paths } = splitUploads(messageText(message));
  if (paths.length) node.append(h("div", { class: "user-files" }, paths.map(fileLink)));
  if (text.trim()) node.append(h("div", { class: "bubble prose", html: renderMarkdown(text) }));
  node.append(footMeta(message));
  return node;
}

function fileLink(path) {
  return h("a", { class: "file-link", href: downloadHref(path), download: basename(path), text: basename(path) });
}

function renderAssistantMessage(message) {
  const blocks = h("div", { class: "blocks" });
  for (const block of Array.isArray(message.content) ? message.content : []) {
    const el = renderContentBlock(block, message.usage?.reasoning);
    if (el) blocks.append(el);
  }

  if (!blocks.childElementCount) {
    const node = h("article", { class: "msg msg-assistant" });
    if (message.errorMessage) {
      node.append(h("div", { class: "msg-error", text: message.errorMessage }));
    } else {
      const label = message.stopReason === "aborted" ? "stopped" : "no response";
      node.append(h("div", { class: "rule", text: label }));
    }
    return node;
  }

  const node = h("article", { class: "msg msg-assistant" }, blocks);
  if (message.errorMessage) node.append(h("div", { class: "msg-error", text: message.errorMessage }));
  node.append(footMeta(message));
  return node;
}

function renderContentBlock(block, reasoningTokens) {
  if (!block) return null;
  if (block.type === "text") return h("div", { class: "prose", html: renderMarkdown(block.text || "") });
  if (block.type === "thinking") return thinkingBlock(block.thinking || "", false, reasoningTokens);
  if (block.type === "toolCall") return renderToolCard(block);
  if (block.type === "image") return h("div", { class: "user-images" }, imageThumb(block, 120));
  return null;
}

function thinkingBlock(text, live, tokens) {
  const details = h("details", { class: "thinking", dataset: { live: live ? "true" : "false" } });
  const summary = h("summary");
  const body = h("div", { class: "think-body" });
  body.textContent = text;
  summary.textContent = `Thought for ${formatTokens(tokens || estimateTokens(text))} tokens`;
  details.append(summary, body);
  return details;
}

function estimateTokens(text) {
  return Math.max(0, Math.round(String(text || "").length / 4));
}

const CUSTOM_LABELS = {
  "subagent-notify": "worker done",
  "subagent-completion-unanswered": "worker, unanswered",
  "subagent-completion-unhandled": "worker, unhandled",
  "subagent-incremental-child-notify": "worker",
  "subagent-wait-subscription": "worker",
  "subagent-supervisor-blocked": "worker blocked",
  "subagent-supervisor-unanswered": "worker, unanswered",
  "subagent_watchdog_clarification": "worker needs input",
  "subagent-watchdog-warning": "worker warning",
  "subagent-compaction-resume": "worker",
};

function renderCustomMessage(message) {
  if (message.customType === "subagent-notify" || String(message.customType || "").startsWith("subagent-completion-")) {
    return renderSubagentNotice(message);
  }
  const node = h("div", { class: "notice" });
  node.append(h("span", { class: "notice-tag", text: CUSTOM_LABELS[message.customType] || message.customType || "extension" }));
  const text = messageText(message);
  if (text) node.append(h("div", { class: "prose", html: renderMarkdown(text) }));
  return node;
}

function renderCompactionSummary(message) {
  const details = h("details", { class: "notice-details" });
  details.append(
    h("summary", { text: `Older messages were shortened, from ${formatTokens(message.tokensBefore)} tokens` }),
    h("div", { class: "prose", html: renderMarkdown(message.summary || "") })
  );
  return h("div", { class: "notice" }, details);
}

function renderBranchSummary(message) {
  const details = h("details", { class: "notice-details" });
  details.append(
    h("summary", { text: "Branch summary" }),
    h("div", { class: "prose", html: renderMarkdown(message.summary || "") })
  );
  return h("div", { class: "notice" }, details);
}

function renderBashExecution(message) {
  const call = { id: `bash-${message.timestamp}`, name: "bash", arguments: { command: message.command } };
  const info = {
    status: message.cancelled || (message.exitCode !== undefined && message.exitCode !== 0) ? "error" : "done",
    output: message.output || "",
    images: [],
    durationMs: null,
  };
  return toolCard(call, info);
}

function imageThumb(block, size) {
  const src = imageSrc(block);
  const button = h("button", {
    class: "thumb",
    type: "button",
    "aria-label": "Open image",
    style: size && size !== 72 ? `width:${size}px;height:${size}px` : null,
  });
  button.append(h("img", { src, alt: "Attached image", loading: "lazy" }));
  button.addEventListener("click", () => openViewer(src));
  return button;
}

// -------------------------------------------------------------------- tools
function toolIconName(name) {
  const key = String(name || "").toLowerCase();
  if (TOOL_ICONS[key]) return TOOL_ICONS[key];
  if (key.includes("bash") || key.includes("shell")) return "terminal";
  if (key.includes("read") || key.includes("write")) return "file";
  if (key.includes("search") || key.includes("grep")) return "search";
  return "tool";
}

function partialArgsSummary(raw) {
  const match = String(raw || "").match(/"(command|file_path|path|pattern|query|url)"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (match) {
    try {
      return JSON.parse(`"${match[2]}"`);
    } catch {
      return match[2];
    }
  }
  return oneLine(String(raw || "").replace(/[{}\[\]"]/g, " "), 90);
}

function toolSummary(call) {
  if (call._raw !== undefined && (!call.arguments || !Object.keys(call.arguments).length)) {
    return partialArgsSummary(call._raw);
  }
  const args = call.arguments || {};
  if (typeof args === "string") return oneLine(args);
  if (call.name === "subagent") return subagentSummary(args);
  const picked =
    args.command ?? args.file_path ?? args.path ?? args.pattern ?? args.query ?? args.url ?? args.description ?? args.name ?? args.prompt;
  if (picked !== undefined && picked !== null) return oneLine(picked);
  const key = Object.keys(args)[0];
  if (!key) return "";
  const value = args[key];
  return oneLine(typeof value === "string" ? value : JSON.stringify(value));
}

function subagentSummary(args) {
  const who =
    args.agent ||
    (Array.isArray(args.agents) ? args.agents.filter((item) => typeof item === "string").join(", ") : "") ||
    (Array.isArray(args.tasks) ? `${args.tasks.length} tasks` : "");
  const what = typeof args.task === "string" ? args.task : "";
  return oneLine([who, what].filter(Boolean).join(" · "), 110);
}

function contentParts(content) {
  if (typeof content === "string") return { text: content, images: [] };
  let text = "";
  const images = [];
  const list = Array.isArray(content) ? content : [];
  for (const part of list) {
    if (!part) continue;
    if (part.type === "text" && typeof part.text === "string") {
      text += (text ? "\n" : "") + part.text;
    } else if (isImageBlock(part)) {
      images.push(part);
    }
  }
  return { text, images };
}

function toolFilePath(call) {
  const args = call?.arguments;
  if (!args || typeof args !== "object") return "";
  const value = args.path ?? args.file_path ?? args.filePath;
  return typeof value === "string" ? value.trim() : "";
}

function downloadHref(path, inline = false) {
  return `/api/file?path=${encodeURIComponent(path)}${inline ? "&inline=1" : ""}`;
}

function isWorkerTool(call, info) {
  const details = info?.details;
  if (!details || typeof details !== "object") return false;
  if (call?.name === "subagent") return true;
  return (
    Array.isArray(details.results) &&
    details.results.some((item) => item && typeof item === "object" && ("agent" in item || "progressSummary" in item))
  );
}

function workerList(details) {
  if (!details || typeof details !== "object") return [];
  if (Array.isArray(details.progress) && details.progress.length) return details.progress;
  if (Array.isArray(details.results) && details.results.length) return details.results;
  if (Array.isArray(details.runs) && details.runs.length) return details.runs;
  return [];
}

function workerState(item) {
  const progress = item?.progress && typeof item.progress === "object" ? item.progress : {};
  const raw = String(progress.status || item?.status || "").toLowerCase();
  if (["completed", "complete", "done", "success", "succeeded"].includes(raw)) return { kind: "done", label: "done" };
  if (["cancelled", "canceled", "aborted", "interrupted", "stopped"].includes(raw)) return { kind: "muted", label: raw || "cancelled" };
  if (["failed", "error", "timeout", "timed_out"].includes(raw)) return { kind: "error", label: raw === "timed_out" ? "timeout" : raw || "failed" };
  if (typeof item?.exitCode === "number" && !raw) return item.exitCode === 0 ? { kind: "done", label: "done" } : { kind: "error", label: `exit ${item.exitCode}` };
  if (raw) return { kind: "running", label: raw };
  return { kind: "running", label: "running" };
}

function workerPanel(call, info, node) {
  if (!isWorkerTool(call, info)) return null;
  const details = info.details;
  const list = workerList(details);
  const open = node._workerOpen || (node._workerOpen = new Set());

  const panel = h("div", { class: "workers" });
  if (!list.length) {
    if (!details.asyncId) return null;
    panel.append(h("div", { class: "workers-mode", text: `async · ${String(details.asyncId).slice(0, 8)} · detached` }));
    return panel;
  }
  if (details.mode) {
    const label = list.length > 1 ? `${details.mode} · ${list.length} workers` : details.mode;
    panel.append(h("div", { class: "workers-mode", text: label }));
  }

  list.forEach((item, index) => {
    const progress = { ...(item && typeof item === "object" ? item : {}), ...(item?.progress || {}) };
    const state = workerState(item);
    const agent = oneLine(progress.agent || item?.agent || "worker", 32);
    const model = oneLine(item?.model || progress.model || "", 40);
    const tokens = Number(progress.tokens ?? item?.progressSummary?.tokens ?? item?.usage?.total ?? 0);
    const toolCount = Number(progress.toolCount ?? item?.progressSummary?.toolCount ?? 0);
    const duration = Number(progress.durationMs ?? item?.progressSummary?.durationMs ?? 0);
    const meta = [
      toolCount ? `${toolCount} ${toolCount === 1 ? "tool" : "tools"}` : "",
      tokens ? `${formatTokens(tokens)} tok` : "",
      duration ? formatDuration(duration) : "",
    ]
      .filter(Boolean)
      .join(" · ");

    const row = h("div", { class: "worker", dataset: { status: state.kind } });
    const head = h(
      "button",
      { class: "worker-head", type: "button", "aria-expanded": open.has(index) ? "true" : "false" },
      h("span", { class: "worker-dot" }),
      h("span", { class: "worker-agent", text: agent }),
      h("span", { class: "worker-state", text: state.label }),
      h("span", { class: "worker-meta", text: meta }),
      h("span", { class: "worker-chev", html: ICONS.chevron, "aria-hidden": "true" })
    );
    const body = h("div", { class: "worker-body" });
    body.hidden = !open.has(index);

    const task = oneLine(item?.task && item.task !== "[prompt redacted]" ? item.task : "", 260);
    if (task) body.append(h("p", { class: "worker-task", text: task }));

    const recent = Array.isArray(progress.recentTools) ? progress.recentTools.slice(-5) : [];
    if (recent.length) {
      const tools = h("div", { class: "worker-tools" });
      for (const entry of recent) {
        const name = typeof entry?.tool === "string" ? entry.tool : "tool";
        const args = oneLine(typeof entry?.args === "string" ? entry.args : "", 90);
        tools.append(h("div", { class: "worker-tool" }, h("span", { text: name }), args ? h("span", { class: "worker-tool-arg", text: args }) : null));
      }
      body.append(tools);
    }

    if (model) body.append(h("div", { class: "worker-fact" }, h("span", { text: "model" }), h("code", { text: model })));
    const exit = typeof item?.exitCode === "number" ? `exit ${item.exitCode}` : "";
    if (exit) body.append(h("div", { class: "worker-fact" }, h("span", { text: "status" }), h("code", { text: exit })));

    const output = String(item?.finalOutput || (Array.isArray(progress.recentOutput) ? progress.recentOutput.slice(-10).join("\n") : "")).trim();
    if (output) body.append(h("pre", { class: "worker-output", text: output }));

    head.addEventListener("click", () => {
      const next = body.hidden;
      body.hidden = !next;
      head.setAttribute("aria-expanded", String(next));
      if (next) open.add(index);
      else open.delete(index);
    });
    row.append(head, body);
    panel.append(row);
  });

  return panel;
}

function toolCard(call, info) {
  const data = info || { status: "pending", output: "", images: [] };
  const node = h("article", { class: "tool", dataset: { toolId: call.id, status: data.status || "pending" } });
  const iconEl = h("span", { class: "tool-icon", html: ICONS[toolIconName(call.name)] });
  const nameEl = h("span", { class: "tool-name" });
  const argEl = h("span", { class: "tool-arg" });
  const durationEl = h("span", { class: "tool-dur" });
  const dot = h("span", { class: "tool-dot" });
  const head = h(
    "button",
    { class: "tool-head", type: "button", "aria-expanded": "false" },
    iconEl,
    nameEl,
    argEl,
    h("span", { class: "tool-meta" }, durationEl, dot)
  );
  // Sibling of the button, not nested inside it: interactive elements can't nest.
  const dl = h("a", { class: "tool-dl", title: "Download file", hidden: true, html: ICONS.download });
  const out = h("pre", { class: "tool-out" });
  const workers = h("div", { class: "workers", hidden: true });
  const note = h("div", { class: "tool-note" });
  const imgs = h("div", { class: "tool-imgs" });
  const body = h("div", { class: "tool-body" }, workers, out, note, imgs);
  node.append(h("div", { class: "tool-row" }, head, dl), body);
  node._refs = { head, nameEl, argEl, durationEl, body, out, workers, note, imgs, dl };
  node._call = call;
  node._open = false;
  head.addEventListener("click", () => {
    setToolOpen(node, !node._open);
    if (node._open) S.openTools.add(call.id);
    else S.openTools.delete(call.id);
  });
  paintToolCard(node, call, data, true);
  return node;
}

function setToolOpen(node, open) {
  node._open = open;
  node._refs.body.hidden = !open;
  node._refs.head.setAttribute("aria-expanded", String(open));
}

function paintToolCard(node, call, info, initial = false) {
  const refs = node._refs;
  const status = info?.status || "pending";
  const previousStatus = node.dataset.status;
  node.dataset.status = status;
  node._call = call;

  refs.nameEl.textContent = call.name || "tool";
  const summary = toolSummary(call);
  refs.argEl.textContent = summary;
  refs.argEl.dataset.empty = summary ? "false" : "true";

  const filePath = toolFilePath(call);
  refs.dl.hidden = !filePath;
  if (filePath) {
    refs.dl.href = downloadHref(filePath);
    refs.dl.download = filePath.slice(filePath.lastIndexOf("/") + 1);
    refs.dl.title = `Download ${filePath}`;
  }
  refs.durationEl.textContent = formatDuration(info?.durationMs);
  refs.durationEl.hidden = !info?.durationMs;

  const output = typeof info?.output === "string" ? info.output : "";
  refs.out.textContent = output;

  refs.workers.textContent = "";
  const workers = workerPanel(call, info, node);
  refs.workers.hidden = !workers;
  if (workers) refs.workers.append(workers);
  // "(running...)" is the subagent tool's placeholder; the live worker rows say it better.
  refs.out.hidden = Boolean(workers) && !output.trim().replace("(running...)", "").trim();

  const noteText =
    info?.note || (!output ? (status === "running" ? "running…" : status === "error" ? "failed" : "") : "");
  refs.note.textContent = noteText;
  refs.note.hidden = !noteText || Boolean(output);

  refs.imgs.textContent = "";
  for (const image of info?.images || []) refs.imgs.append(imageThumb(image, 56));

  if (initial) {
    // Errors open so a failure is visible; a running tool stays a one-line row until tapped.
    setToolOpen(node, status === "error" || S.openTools.has(call.id));
  } else if (status !== previousStatus) {
    if (status === "error") setToolOpen(node, true);
    else if (status === "done") setToolOpen(node, S.openTools.has(call.id));
  }
}

function findToolCard(id) {
  if (!id) return null;
  try {
    return thread.querySelector(`.tool[data-tool-id="${CSS.escape(id)}"]`);
  } catch {
    return null;
  }
}

function updateToolCard(id) {
  const card = findToolCard(id);
  if (!card) return false;
  paintToolCard(card, card._call, S.tools.get(id) || { status: "pending", output: "", images: [] });
  refreshRunGroup(card);
  return true;
}

function renderToolCard(call) {
  const info = S.tools.get(call.id) || { status: "pending", output: "", images: [], durationMs: null };
  return toolCard(call, info);
}

function applyToolResult(message) {
  const existing = S.tools.get(message.toolCallId) || {};
  const { text, images } = contentParts(message.content);
  S.tools.set(message.toolCallId, {
    ...existing,
    status: message.isError ? "error" : "done",
    output: text || existing.output || "",
    images: images.length ? images : existing.images || [],
    details: message.details ?? existing.details,
    durationMs: message.durationMs ?? existing.durationMs,
  });
  if (message.toolName === "subagent") {
    ingestSubagentDetails(
      { id: message.toolCallId, name: message.toolName, arguments: toolArgsFor(message.toolCallId) },
      message.details,
      message.timestamp
    );
  }
  const card = findToolCard(message.toolCallId);
  if (!card) return false;
  paintToolCard(card, card._call, S.tools.get(message.toolCallId));
  refreshRunGroup(card);
  return true;
}

function renderOrphanToolResult(message) {
  const { text, images } = contentParts(message.content);
  const call = { id: message.toolCallId || `tool-${message.timestamp}`, name: message.toolName || "tool", arguments: {} };
  return toolCard(call, {
    status: message.isError ? "error" : "done",
    output: text,
    images,
    details: message.details,
    durationMs: message.durationMs,
  });
}

// ---------------------------------------------------------------- live view
function liveInfoFor(id) {
  return S.tools.get(id) || { status: "pending", output: "", images: [], durationMs: null };
}

function createLiveBlock(block) {
  if (block.type === "text") {
    return { kind: "text", node: h("div", { class: "prose" }), text: null };
  }
  if (block.type === "thinking") {
    const details = h("details", { class: "thinking", dataset: { live: "true" } });
    const summary = h("summary", { text: "Thinking" });
    const body = h("div", { class: "think-body" });
    details.append(summary, body);
    return { kind: "thinking", node: details, summary, body, text: null, tokens: -1 };
  }
  if (block.type === "toolCall") {
    const node = toolCard({ ...block, arguments: block.arguments || {} }, liveInfoFor(block.id));
    return { kind: "toolCall", node, callId: block.id };
  }
  if (block.type === "image") {
    return { kind: "image", node: h("div", { class: "user-images" }, imageThumb(block, 120)), text: null };
  }
  return null;
}

function updateLiveBlock(entry, block) {
  if (entry.kind === "text") {
    const text = block.text || "";
    if (text !== entry.text) {
      entry.text = text;
      entry.node.innerHTML = renderMarkdown(text);
    }
    return;
  }
  if (entry.kind === "thinking") {
    const text = block.thinking || "";
    if (text !== entry.text) {
      entry.text = text;
      entry.body.textContent = text;
    }
    const tokens = estimateTokens(text);
    if (tokens !== entry.tokens) {
      entry.tokens = tokens;
      entry.summary.textContent = `Thinking, ${formatTokens(tokens)} tokens`;
    }
    return;
  }
  if (entry.kind === "toolCall") {
    const call = { ...block, arguments: block.arguments || {} };
    if (entry.callId !== block.id) {
      const replacement = toolCard(call, liveInfoFor(block.id));
      entry.node.replaceWith(replacement);
      entry.node = replacement;
      entry.callId = block.id;
      return;
    }
    paintToolCard(entry.node, call, liveInfoFor(block.id));
  }
}

function syncLive() {
  if (!S.live) {
    if (S.liveRoot) {
      S.liveRoot.remove();
      S.liveRoot = null;
      S.liveBlocks.clear();
    }
    return;
  }

  if (!S.liveRoot) {
    const blocks = h("div", { class: "blocks" });
    const label = h("span", { text: "streaming" });
    const foot = h("div", { class: "msg-foot" }, copyButton(() => messageText(S.live)), label);
    const root = h("article", { class: "msg msg-assistant is-live" }, blocks, foot);
    root._label = label;
    root._blocks = blocks;
    thread.append(root);
    S.liveRoot = root;
  }

  const content = Array.isArray(S.live.content) ? S.live.content : [];
  for (const [index, entry] of S.liveBlocks) {
    if (index >= content.length || entry.kind !== content[index].type) {
      entry.node.remove();
      S.liveBlocks.delete(index);
    }
  }

  content.forEach((block, index) => {
    let entry = S.liveBlocks.get(index);
    if (!entry) {
      entry = createLiveBlock(block);
      if (!entry) return;
      S.liveBlocks.set(index, entry);
    }
    updateLiveBlock(entry, block);
    S.liveRoot._blocks.append(entry.node);
  });

  const label = S.liveRoot._label;
  const sessionUsage = S.live.usage;
  label.textContent = sessionUsage?.totalTokens ? `${formatTokens(sessionUsage.totalTokens)} tokens` : "";

  if (S.nearBottom) transcript.scrollTop = transcript.scrollHeight;
}

function scheduleLive() {
  if (S.liveTimer) return;
  S.liveTimer = requestAnimationFrame(() => {
    S.liveTimer = 0;
    const now = performance.now();
    if (now - S.liveAt < 55) {
      window.setTimeout(scheduleLive, 55 - (now - S.liveAt));
      return;
    }
    S.liveAt = now;
    syncLive();
  });
}

// --------------------------------------------------------------- SSE events
let eventSource = null;
let sseBackoff = 1500;
let reconnectTimer = 0;
let lastResumeAt = 0;
// How long the app may sit in the background before its stream is assumed dead on return.
const RESUME_STALE_MS = 4000;

function connectSSE() {
  if (S.mock || !("EventSource" in window)) return;
  window.clearTimeout(reconnectTimer);
  reconnectTimer = 0;
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  let source;
  try {
    source = new EventSource("/api/events");
  } catch {
    showBanner("offline — retrying");
    scheduleReconnect();
    return;
  }
  eventSource = source;
  source.addEventListener("open", () => {
    const wasConnected = S.connected;
    S.connected = true;
    sseBackoff = 1500;
    hideBanner();
    if (wasConnected && !S.streaming) refreshBootstrap({ quiet: true });
  });
  source.addEventListener("pi", onEvent);
  source.addEventListener("message", onEvent);
  source.addEventListener("error", () => {
    if (eventSource !== source) return;
    S.connected = false;
    showBanner("connection lost — retrying");
    // Stop EventSource's own fixed retry loop so an expired cookie cannot spin forever.
    source.close();
    eventSource = null;
    void recoverStream();
  });
}

// Drop the current stream and open a new one right away. The server replays the records missed
// while it was gone, so a reconnect alone recovers a turn that finished in the background.
function reconnectStream() {
  S.connected = false;
  sseBackoff = 1500;
  connectSSE();
}

// A 401 on /api/events means the cookie expired: bootstrap routes it to the login sheet instead
// of retrying forever behind a "connection lost" banner.
async function recoverStream() {
  const ok = await refreshBootstrap({ quiet: true });
  if (S.loginShown) return;
  if (!ok) showBanner("offline — retrying");
  scheduleReconnect();
}

function scheduleReconnect() {
  if (S.mock || S.loginShown || reconnectTimer) return;
  const delay = sseBackoff;
  sseBackoff = Math.min(sseBackoff * 2, 30_000);
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = 0;
    if (!eventSource && !S.loginShown) connectSSE();
  }, delay);
}

// A phone that was suspended can hold an EventSource that still reports OPEN but never fires
// `error` and never delivers another record (iOS does this on app switch and sleep). That was the
// "chat is stuck until I reload" state: the turn had settled while we were away, so `streaming`
// stayed true and no refresh was ever scheduled. Treat every return to the foreground as a
// resumption: reopen the stream and re-read the authoritative state from the server.
function resumeStream({ force = false } = {}) {
  if (S.mock || S.loginShown || !S.started) return;
  if (document.visibilityState === "hidden") return;
  // `focus`, `visibilitychange` and `pageshow` often all fire for one app switch.
  const now = Date.now();
  if (now - lastResumeAt < 800) return;
  lastResumeAt = now;
  const hiddenFor = S.hiddenAt ? Date.now() - S.hiddenAt : 0;
  S.hiddenAt = 0;
  const alive = eventSource && eventSource.readyState === 1; // EventSource.OPEN
  if (!alive || force || hiddenFor >= RESUME_STALE_MS) reconnectStream();
  // Bootstrap is authoritative and cheap; `keepLive` keeps a partial answer on screen if pi is
  // still streaming. It also clears a streaming flag that outlived its turn.
  refreshBootstrap({ quiet: true, keepLive: true });
}

function noteHidden() {
  if (document.visibilityState === "hidden") S.hiddenAt = Date.now();
}

function onEvent(event) {
  let record;
  try {
    record = JSON.parse(event.data);
  } catch {
    return;
  }
  const seq = Number(record.seq ?? event.lastEventId);
  onRecord(record, Number.isFinite(seq) ? seq : 0);
}

function onRecord(record, seq) {
  if (!record || typeof record.type !== "string") return;
  // `seq` restarts at 1 when the server restarts, and the oldest retained record is replayed on a
  // fresh connection. Tell the two apart with the server clock (`at`): a record whose sequence is
  // behind ours but whose timestamp is ahead can only come from a new server process. Without
  // this, a phone that reconnected after a restart silently dropped every later event.
  const at = Number(record.at) || 0;
  if (record.type !== "resync" && seq) {
    const newerEpoch = at > 0 && at > S.lastEventAt;
    if (seq <= S.lastSeq && !newerEpoch) return;
    if (seq <= S.lastSeq) S.lastSeq = seq - 1;
  }
  S.lastSeq = Math.max(S.lastSeq, seq || 0);
  if (at) S.lastEventAt = Math.max(S.lastEventAt, at);

  switch (record.type) {
    case "resync":
      refreshBootstrap({ quiet: true });
      break;
    case "status":
      if (typeof record.piRunning === "boolean") S.piRunning = record.piRunning;
      if (typeof record.streaming === "boolean") S.streaming = record.streaming;
      if (typeof record.workspace === "string" && record.workspace !== S.workspace) {
        S.workspace = record.workspace;
        renderHeader();
      }
      renderStatus();
      updateSendState();
      break;
    case "spawn":
      if (record.ok === false) {
        showToast(`pi failed to start${record.error ? `: ${record.error}` : ""}`, "error");
      } else {
        showToast("pi restarted", "info");
        // The first bootstrap can race extension loading; retry once if it came back empty.
        if (!S.commands.length || !S.models.length || !S.state.model) {
          window.setTimeout(() => refreshBootstrap({ quiet: true }), 500);
        }
      }
      break;
    case "log":
      if (record.level === "error") console.warn("[pi]", record.message);
      break;
    case "message_start":
      if (record.message?.role === "assistant") {
        S.live = {
          role: "assistant",
          content: [],
          model: record.message.model,
          provider: record.message.provider,
          usage: record.message.usage,
          timestamp: record.message.timestamp || Date.now(),
        };
        S.streaming = true;
        renderStatus();
        updateSendState();
        syncLive();
      }
      break;
    case "message_update":
      handleMessageUpdate(record);
      break;
    case "message_end":
      handleMessageEnd(record.message);
      break;
    case "tool_execution_start":
      S.tools.set(record.toolCallId, {
        status: "running",
        output: "",
        images: [],
        durationMs: null,
        args: record.args,
      });
      updateToolCard(record.toolCallId);
      break;
    case "tool_execution_update": {
      const { text, images } = contentParts(record.partialResult?.content ?? record.partialResult);
      const existing = S.tools.get(record.toolCallId) || {};
      S.tools.set(record.toolCallId, {
        ...existing,
        status: "running",
        output: text || existing.output || "",
        images: images.length ? images : existing.images || [],
        details: record.partialResult?.details ?? existing.details,
      });
      if (record.toolName === "subagent") {
        ingestSubagentDetails({ id: record.toolCallId, name: record.toolName, arguments: record.args }, record.partialResult?.details);
      }
      updateToolCard(record.toolCallId);
      break;
    }
    case "tool_execution_end": {
      const { text, images } = contentParts(record.result?.content ?? record.result);
      const existing = S.tools.get(record.toolCallId) || {};
      S.tools.set(record.toolCallId, {
        ...existing,
        status: record.isError ? "error" : "done",
        output: text || existing.output || "",
        images: images.length ? images : existing.images || [],
        details: record.result?.details ?? existing.details,
        durationMs: record.durationMs ?? existing.durationMs,
      });
      if (record.toolName === "subagent") {
        ingestSubagentDetails({ id: record.toolCallId, name: record.toolName, arguments: record.args }, record.result?.details);
      }
      updateToolCard(record.toolCallId);
      break;
    }
    case "queue_update":
      S.queue = { steering: record.steering || [], followUp: record.followUp || [] };
      renderQueue();
      break;
    case "thinking_level_changed":
      S.state.thinkingLevel = record.level;
      renderStatus();
      break;
    case "session_info_changed":
      S.state.sessionName = record.name || "";
      renderHeader();
      break;
    case "agent_start":
      S.streaming = true;
      renderStatus();
      updateSendState();
      break;
    case "agent_settled":
      S.streaming = false;
      if (S.live) {
        S.live = null;
        renderTranscript();
      }
      renderStatus();
      updateSendState();
      window.setTimeout(() => refreshBootstrap({ quiet: true }), 350);
      break;
    case "compaction_start":
      showToast("shortening the chat…", "info");
      break;
    case "compaction_end":
      if (record.errorMessage) showToast(`the chat could not be shortened: ${record.errorMessage}`, "error");
      else showToast(record.aborted ? "shortening was stopped" : "older messages are now a summary", record.aborted ? "warning" : "success");
      refreshBootstrap({ quiet: true });
      break;
    case "auto_retry_start":
      showToast(`retrying ${record.attempt}/${record.maxAttempts} · ${oneLine(record.errorMessage, 80)}`, "warning");
      break;
    case "auto_retry_end":
      if (record.success === false && record.finalError) showToast(record.finalError, "error");
      break;
    case "extension_error":
      showToast(oneLine(record.error, 160), "error");
      break;
    case "dialog": {
      const dialog = normalizeDialog(record.request || record);
      if (!S.dialogs.some((item) => item.id === dialog.id)) S.dialogs.push(dialog);
      queueDialogs();
      break;
    }
    case "dialog_resolved":
      S.dialogs = S.dialogs.filter((item) => item.id !== record.id);
      if (S.activeDialog === record.id) {
        S.activeDialog = null;
        closeSheet();
        window.setTimeout(queueDialogs, 220);
      }
      break;
    case "extension_ui_request":
      handleExtensionUI(record);
      break;
    case "session_info":
      break;
    default:
      break;
  }
}

function handleExtensionUI(record) {
  if (["select", "confirm", "input", "editor"].includes(record.method)) {
    const dialog = normalizeDialog(record);
    if (!S.dialogs.some((item) => item.id === dialog.id)) S.dialogs.push(dialog);
    queueDialogs();
    return;
  }
  if (record.method === "notify") {
    showToast(oneLine(record.message, 240), record.notifyType || "info", 4000, "notify");
  } else if (record.method === "set_editor_text") {
    input.value = plainText(record.text);
    autosize();
    updateSendState();
  } else if (record.method === "setStatus") {
    const text = oneLine(record.statusText, 80);
    if (text) S.extStatus.set(record.statusKey || "ext", text);
    else S.extStatus.delete(record.statusKey || "ext");
    renderStatus();
  } else if (record.method === "setTitle") {
    document.title = oneLine(record.title, 120) || "pi mobile";
  } else if (record.method === "setWidget" && record.widgetKey === "subagent-async" && Array.isArray(record.widgetLines)) {
    const marker = "PI_SUBAGENT_ASYNC_JSON:";
    for (const line of record.widgetLines) {
      const text = String(line || "");
      const at = text.indexOf(marker);
      if (at < 0) continue;
      try {
        ingestFleetSnapshot(JSON.parse(text.slice(at + marker.length)));
      } catch {
        // A truncated/unknown snapshot is not worth a toast; the next one arrives shortly.
      }
    }
  }
}

function handleMessageUpdate(record) {
  const event = record.assistantMessageEvent;
  if (!event) return;
  if (!S.live) {
    S.live = { role: "assistant", content: [], timestamp: Date.now() };
    syncLive();
  }
  const content = S.live.content;
  const index = Number(event.contentIndex ?? 0);

  switch (event.type) {
    case "start":
      S.live.content = [];
      break;
    case "text_start":
      content[index] = { type: "text", text: "" };
      break;
    case "text_delta": {
      const block = content[index];
      if (!block || block.type !== "text") content[index] = { type: "text", text: event.delta || "" };
      else block.text += event.delta || "";
      break;
    }
    case "text_end":
      content[index] = { type: "text", text: event.content || "" };
      break;
    case "thinking_start":
      content[index] = { type: "thinking", thinking: "" };
      break;
    case "thinking_delta": {
      const block = content[index];
      if (!block || block.type !== "thinking") content[index] = { type: "thinking", thinking: event.delta || "" };
      else block.thinking += event.delta || "";
      break;
    }
    case "thinking_end":
      content[index] = { type: "thinking", thinking: event.content || "" };
      break;
    case "toolcall_start":
      content[index] = {
        type: "toolCall",
        id: event.id || `call-${index}`,
        name: event.toolName || "tool",
        arguments: {},
        _raw: "",
        _streaming: true,
      };
      break;
    case "toolcall_delta": {
      const block = content[index];
      if (block && block.type === "toolCall") {
        block._raw = (block._raw || "") + (event.delta || "");
      }
      break;
    }
    case "toolcall_end":
      content[index] = { ...(event.toolCall || {}), _streaming: false };
      break;
    default:
      break;
  }

  if (record.usage) S.live.usage = record.usage;
  S.streaming = true;
  scheduleLive();
}

function messageKey(message) {
  if (!message || !message.role) return "";
  return `${message.role}:${message.timestamp ?? ""}:${message.model ?? ""}:${message.stopReason ?? ""}`;
}

function handleMessageEnd(message) {
  if (!message || !message.role || message.role === "system") return;
  // Bootstrap snapshots lastSeq before its reads, so an event in that window is also already
  // in `messages`; drop the replay instead of appending the same message twice.
  const key = messageKey(message);
  if (key && message.timestamp && S.messages.some((item) => messageKey(item) === key)) {
    if (message.role === "assistant") S.live = null;
    return;
  }
  if (message.role === "assistant") {
    S.messages.push(message);
    S.live = null;
    renderTranscript();
  } else if (message.role === "user") {
    const text = messageText(message).trim();
    const imageCount = messageImages(message).length;
    const index = S.messages.findIndex(
      (item) => item._optimistic && messageText(item).trim() === text && messageImages(item).length === imageCount
    );
    if (index >= 0) S.messages[index] = message;
    else S.messages.push(message);
    renderTranscript();
  } else if (message.role === "toolResult") {
    S.messages.push(message);
    if (!applyToolResult(message)) renderTranscript();
  } else {
    S.messages.push(message);
    if (message.role === "custom") ingestSubagentMessage(message);
    renderTranscript();
  }
  renderStatus();
}

// -------------------------------------------------------------- send / stop
async function sendDraft(behavior) {
  if (S.attachments.some((item) => item.file && !item.path)) {
    showToast("Wait for the upload to finish, or remove the file.", "info");
    return;
  }
  const uploads = S.attachments.filter((item) => item.file).map((item) => item.path);
  const text = joinUploads(input.value.trim(), uploads);
  const images = S.attachments
    .filter((item) => !item.file)
    .map((image) => ({ data: image.data, mimeType: image.mimeType }));
  // /api/prompt requires a non-empty message; images ride along with text.
  if (!text) return;

  if (S.mock) {
    simulateSend(text, images, behavior);
    return;
  }

  const payload = { message: text };
  if (images.length) payload.images = images;
  if (behavior) payload.behavior = behavior;

  try {
    const response = await api("POST", "/api/prompt", payload);
    appendOptimisticUser(text, images);
    clearDraft();
    scrollToBottom(true);
    if (response?.disposition && !["started", "handled"].includes(response.disposition)) {
      showToast(`queued · ${response.disposition}`, "info");
    }
  } catch (error) {
    if (error.status === 409) {
      openConflictSheet();
      return;
    }
    if (error.status === 401) {
      showLogin();
      return;
    }
    showToast(error.message || "could not send", "error");
  }
}

function appendOptimisticUser(text, images) {
  const lastUser = [...S.messages].reverse().find((message) => message.role === "user" && !message._optimistic);
  const already =
    lastUser && messageText(lastUser).trim() === text && messageImages(lastUser).length === images.length;
  if (already) return;
  const content = [];
  if (text) content.push({ type: "text", text });
  for (const image of images) content.push({ type: "image", data: image.data, mimeType: image.mimeType });
  S.messages.push({ role: "user", content, timestamp: Date.now(), _optimistic: true });
  renderHeader();
  renderTranscript();
}

function simulateSend(text, images, behavior) {
  if (S.streaming && !behavior) {
    openConflictSheet();
    return;
  }
  const content = [];
  if (text) content.push({ type: "text", text });
  for (const image of images) content.push({ type: "image", ...image });
  S.messages.push({ role: "user", content, timestamp: Date.now(), _optimistic: true });
  renderHeader();
  clearDraft();
  renderTranscript();
  scrollToBottom(true);
}

function clearDraft() {
  input.value = "";
  for (const image of S.attachments) {
    if (image.url) URL.revokeObjectURL(image.url);
  }
  S.attachments = [];
  renderAttachments();
  autosize();
  updateSendState();
  closePalette();
  input.focus({ preventScroll: true });
}

async function abortRun() {
  if (S.mock) {
    S.streaming = false;
    S.live = null;
    renderTranscript();
    renderStatus();
    updateSendState();
    return;
  }
  try {
    await api("POST", "/api/abort");
  } catch (error) {
    showToast(error.message || "abort failed", "error");
  }
}

function openConflictSheet() {
  openSheet({
    title: "pi is still working",
    subtitle: "Your message was not sent. Choose how it should be delivered.",
    body: h(
      "div",
      { class: "sheet-note" },
      "Follow up queues the message until pi settles. Steer interrupts the current turn and applies it immediately."
    ),
    actions: [
      {
        label: "Follow up",
        class: "btn btn-primary",
        onClick: () => {
          closeSheet();
          sendDraft("followUp");
        },
      },
      {
        label: "Steer",
        class: "btn",
        onClick: () => {
          closeSheet();
          sendDraft("steer");
        },
      },
    ],
  });
}

function updateSendState() {
  const files = S.attachments.filter((item) => item.file);
  const ready = files.every((item) => item.path);
  sendBtn.disabled = !ready || (input.value.trim().length === 0 && files.length === 0);
  sendBtn.hidden = S.streaming;
  stopBtn.hidden = !S.streaming;
}

function autosize() {
  input.style.height = "auto";
  const style = getComputedStyle(input);
  const lineHeight = Number.parseFloat(style.lineHeight) || 23;
  const max = lineHeight * 6 + 16;
  const height = Math.min(input.scrollHeight, max);
  input.style.height = `${height}px`;
  input.style.overflowY = input.scrollHeight > max ? "auto" : "hidden";
}

function onComposerKey(event) {
  if (event.isComposing || event.keyCode === 229) return;

  if (S.palette.open) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      movePalette(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      const active = S.palette.items[S.palette.active];
      if (active) insertCommand(active.command.name);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closePalette();
      return;
    }
  }

  const sends = prefs.get("enterSends") ? !event.shiftKey : event.ctrlKey || event.metaKey;
  if (event.key === "Enter" && sends) {
    event.preventDefault();
    composer.requestSubmit();
  }
}

// --------------------------------------------------------------- palette
const SOURCE_GROUPS = { skill: "Skills", prompt: "Prompts", extension: "Extensions" };
const SOURCE_ORDER = ["skill", "prompt", "extension"];

function fuzzyScore(query, text) {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let qi = 0;
  let score = 0;
  let streak = 0;
  let last = -2;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] !== q[qi]) continue;
    score += 1;
    if (i === last + 1) {
      streak += 1;
      score += streak;
    } else {
      streak = 0;
    }
    if (i === 0 || /[\s:/\-_.]/.test(t[i - 1])) score += 3;
    last = i;
    qi++;
  }
  return qi === q.length ? score : -1;
}

function filteredCommands(query) {
  const seen = new Set();
  const groups = new Map(SOURCE_ORDER.map((source) => [source, []]));
  for (const command of S.commands) {
    if (!command || !command.name) continue;
    const key = `${command.source}:${command.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const source = SOURCE_GROUPS[command.source] ? command.source : "extension";
    const nameScore = fuzzyScore(query, command.name);
    const descScore = fuzzyScore(query, command.description || "");
    const score = Math.max(nameScore * 2, descScore, query ? -1 : 0);
    if (score < 0) continue;
    groups.get(source).push({ command, score });
  }
  for (const list of groups.values()) {
    list.sort((a, b) => (b.score - a.score) || a.command.name.localeCompare(b.command.name));
  }
  return groups;
}

function updatePaletteFromInput() {
  const value = input.value;
  const match = value.match(/^\/([^\s]*)$/);
  if (!match) {
    closePalette();
    return;
  }
  openPalette(match[1]);
}

function openPalette(query) {
  S.palette.query = query;
  renderPalette();
  S.palette.open = true;
  paletteEl.hidden = false;
  app.classList.add("palette-open");
}

function closePalette() {
  if (!S.palette.open) return;
  S.palette.open = false;
  paletteEl.hidden = true;
  app.classList.remove("palette-open");
  paletteEl.textContent = "";
}

function renderPalette() {
  const groups = filteredCommands(S.palette.query);
  const flat = [];
  for (const source of SOURCE_ORDER) {
    for (const item of groups.get(source)) flat.push(item);
  }
  S.palette.items = flat;
  S.palette.active = clamp(S.palette.active, 0, Math.max(0, flat.length - 1));
  if (flat.length === 0) S.palette.active = 0;

  paletteEl.textContent = "";
  paletteEl.append(
    h(
      "div",
      { class: "pal-head" },
      h("span", { text: S.palette.query ? `Commands matching “${S.palette.query}”` : "Commands" }),
      h("b", { text: String(flat.length) })
    )
  );

  const scroll = h("div", { class: "pal-scroll" });
  if (flat.length === 0) {
    scroll.append(h("div", { class: "pal-empty", text: "No commands match. Keep typing, or delete the slash." }));
  } else {
    let index = 0;
    for (const source of SOURCE_ORDER) {
      const items = groups.get(source);
      if (!items.length) continue;
      scroll.append(h("div", { class: "pal-group", text: SOURCE_GROUPS[source] }));
      for (const item of items) {
        const position = index++;
        const row = h(
          "button",
          {
            class: "pal-row",
            type: "button",
            role: "option",
            "aria-selected": String(position === S.palette.active),
            dataset: { active: position === S.palette.active ? "true" : "false", index: position },
          },
          h("span", { class: "pal-name", text: `/${item.command.name}` }),
          h("span", { class: "pal-desc", text: item.command.description || "" })
        );
        row.addEventListener("click", () => insertCommand(item.command.name));
        scroll.append(row);
      }
    }
  }
  paletteEl.append(
    scroll,
    h(
      "div",
      { class: "pal-foot" },
      h("span", {}, h("kbd", {}, "↑"), h("kbd", {}, "↓"), " move"),
      h("span", {}, h("kbd", {}, "⏎"), " insert"),
      h("span", {}, h("kbd", {}, "esc"), " close")
    )
  );
  scrollActivePaletteRow();
}

function movePalette(delta) {
  if (!S.palette.items.length) return;
  S.palette.active = (S.palette.active + delta + S.palette.items.length) % S.palette.items.length;
  for (const row of paletteEl.querySelectorAll(".pal-row")) {
    const active = Number(row.dataset.index) === S.palette.active;
    row.dataset.active = active ? "true" : "false";
    row.setAttribute("aria-selected", String(active));
  }
  scrollActivePaletteRow();
}

function scrollActivePaletteRow() {
  const row = paletteEl.querySelector('.pal-row[data-active="true"]');
  if (row) row.scrollIntoView({ block: "nearest" });
}

function insertCommand(name) {
  input.value = `/${name} `;
  input.focus({ preventScroll: true });
  closePalette();
  autosize();
  updateSendState();
}

// ---------------------------------------------------------------- composing
/**
 * Chrome shrinks the page above the keyboard by itself (`interactive-widget` in index.html).
 * Where the keyboard is laid over the page instead, as on iPhones, follow the visible part.
 */
function syncViewport() {
  const viewport = window.visualViewport;
  const root = document.documentElement;
  if (!viewport) return;
  const covered = viewport.scale < 1.05 && window.innerHeight - viewport.height > 120;
  root.classList.toggle("keyboard-over", covered);
  if (covered) {
    root.style.setProperty("--app-h", `${Math.floor(viewport.height)}px`);
    root.style.setProperty("--app-top", `${Math.round(viewport.offsetTop)}px`);
  } else {
    root.style.removeProperty("--app-h");
    root.style.removeProperty("--app-top");
  }
}

function initViewportTracking() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  viewport.addEventListener("resize", syncViewport);
  viewport.addEventListener("scroll", syncViewport);
  syncViewport();
}

function initDockTracking() {
  const dock = $("dock");
  const observer = new ResizeObserver(() => {
    app.style.setProperty("--dock-h", `${Math.round(dock.offsetHeight)}px`);
    // A growing dock (queue, workers, a longer draft) must not cover the newest message.
    scrollToBottom();
  });
  observer.observe(dock);
  app.style.setProperty("--dock-h", `${Math.round(dock.offsetHeight)}px`);
}

function updateJump() {
  const away = !S.nearBottom && !transcript.classList.contains("is-empty");
  const button = $("jumpBtn");
  button.classList.toggle("show", away);
  button.tabIndex = away ? 0 : -1;
}

function scrollToBottom(force) {
  if (!force && !S.nearBottom) return;
  requestAnimationFrame(() => {
    transcript.scrollTop = transcript.scrollHeight;
  });
}

// ------------------------------------------------------------------ images
const MAX_IMAGE_DIMENSION = 1568;
const JPEG_QUALITY = 0.82;
const MAX_ATTACHMENTS = 6;
const MAX_FILES = 10;
const MAX_FILE_BYTES = 500 * 1024 * 1024; // keep in step with server/uploads.ts

let cameraInput = null;
let libraryInput = null;
let filesInput = null;

function initFileInputs() {
  cameraInput = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  libraryInput = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  filesInput = h("input", { type: "file", multiple: true, hidden: true });
  document.body.append(cameraInput, libraryInput, filesInput);
  filesInput.addEventListener("change", () => {
    // The Files picker always sends the original, photos included.
    uploadFiles(Array.from(filesInput.files || []));
    filesInput.value = "";
  });
  for (const element of [cameraInput, libraryInput]) {
    element.addEventListener("change", () => {
      if (element.files && element.files.length) addFiles(element.files);
      element.value = "";
    });
  }
}

function openAttachSheet() {
  const camera = h(
    "button",
    { class: "row", type: "button" },
    h("span", { class: "row-icon", html: ICONS.camera }),
    h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Camera" }), h("span", { class: "row-sub", text: "Take a photo" }))
  );
  camera.addEventListener("click", () => {
    closeSheet();
    cameraInput.click();
  });
  const library = h(
    "button",
    { class: "row", type: "button" },
    h("span", { class: "row-icon", html: ICONS.image }),
    h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Photo library" }), h("span", { class: "row-sub", text: "Sent smaller, so pi can look at them quickly" }))
  );
  const files = h(
    "button",
    { class: "row", type: "button" },
    h("span", { class: "row-icon", html: ICONS.file }),
    h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Files" }), h("span", { class: "row-sub", text: "Any type, original quality, up to 500 MB each" }))
  );
  files.addEventListener("click", () => {
    closeSheet();
    filesInput.click();
  });
  library.addEventListener("click", () => {
    closeSheet();
    libraryInput.click();
  });
  openSheet({
    title: "Attach",
    subtitle: "Files are saved on your computer, where pi can open them.",
    body: [
      camera,
      library,
      files,
      h("div", { class: "sheet-note", text: "On a computer you can also paste or drop files here." }),
    ],
  });
}

function onPaste(event) {
  if (S.sheet) return;
  const items = Array.from(event.clipboardData?.items || []);
  const files = items
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter(Boolean);
  if (files.length) {
    event.preventDefault();
    addFiles(files);
  }
}

function initDragDrop() {
  let depth = 0;
  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
  const clear = () => {
    depth = 0;
    app.classList.remove("dropping");
  };
  window.addEventListener("dragenter", (event) => {
    if (S.sheet || !hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    app.classList.add("dropping");
  });
  window.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (S.sheet) return;
  });
  window.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) clear();
  });
  window.addEventListener("dragend", clear);
  window.addEventListener("blur", clear);
  window.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (S.sheet) return;
    clear();
    addFiles(event.dataTransfer.files);
  });
}

async function addFiles(fileList) {
  const all = Array.from(fileList);
  const files = all.filter((file) => file.type.startsWith("image/"));
  uploadFiles(all.filter((file) => !file.type.startsWith("image/")));
  if (!files.length) return;
  const room = MAX_ATTACHMENTS - S.attachments.filter((item) => !item.file).length;
  if (room <= 0) {
    showToast(`At most ${MAX_ATTACHMENTS} images per message.`, "warning");
    return;
  }
  if (files.length > room) showToast(`Only ${room} more image${room === 1 ? "" : "s"} fit in this message.`, "warning");
  for (const file of files.slice(0, room)) {
    try {
      const prepared = await prepareImage(file);
      S.attachments.push(prepared);
      renderAttachments();
      updateSendState();
    } catch (error) {
      showToast(error.message || "could not read image", "error");
    }
  }
}

function uploadFiles(files) {
  for (const file of files) {
    if (S.attachments.filter((item) => item.file).length >= MAX_FILES) {
      showToast(`At most ${MAX_FILES} files per message.`, "warning");
      break;
    }
    if (file.size > MAX_FILE_BYTES) {
      showToast(`${file.name} is larger than 500 MB.`, "warning");
      continue;
    }
    const item = { file, name: file.name, size: file.size, path: "", error: "", request: null, chip: null };
    S.attachments.push(item);
    startUpload(item);
  }
  renderAttachments();
  updateSendState();
}

// XMLHttpRequest, because fetch cannot report upload progress.
function startUpload(item) {
  item.error = "";
  if (S.mock) {
    item.path = `/home/you/.pi-mobile/uploads/${item.name}`;
    return;
  }
  const request = new XMLHttpRequest();
  item.request = request;
  const settle = (error) => {
    item.request = null;
    item.error = error;
    if (!S.attachments.includes(item)) return;
    if (error) showToast(`${item.name}: ${error}`, "error");
    renderAttachments();
    updateSendState();
  };
  request.upload.addEventListener("progress", (event) => {
    if (event.lengthComputable && item.chip) {
      item.chip.style.setProperty("--done", String(event.loaded / event.total));
    }
  });
  request.addEventListener("load", () => {
    let data = null;
    try {
      data = JSON.parse(request.responseText);
    } catch {
      // handled as a failed upload below
    }
    if (request.status === 200 && data?.path) {
      item.path = data.path;
      item.name = data.name;
      settle("");
      return;
    }
    settle(data?.error || "upload failed");
    if (request.status === 401) showLogin();
  });
  request.addEventListener("error", () => settle("upload failed, check the connection"));
  request.open("POST", `/api/upload?name=${encodeURIComponent(item.file.name)}`);
  request.setRequestHeader("Content-Type", "application/octet-stream");
  request.send(item.file);
}

function renderFileChip(item, remove) {
  const state = item.error ? "failed" : item.path ? "done" : "uploading";
  const detail = { failed: "Failed, tap to retry", done: formatBytes(item.size), uploading: "Uploading…" }[state];
  const main = h(
    state === "failed" ? "button" : "div",
    { class: "attach-file-main", type: state === "failed" ? "button" : null },
    h("span", { class: "attach-file-name", text: item.name }),
    h("span", { class: "attach-file-sub", text: detail })
  );
  if (state === "failed") {
    main.addEventListener("click", () => {
      startUpload(item);
      renderAttachments();
      updateSendState();
    });
  }
  item.chip = h("div", { class: "attach-file", dataset: { state } }, main, remove);
  return item.chip;
}

async function prepareImage(file) {
  const bitmap = await loadBitmap(file);
  const width = bitmap.width || bitmap.naturalWidth;
  const height = bitmap.height || bitmap.naturalHeight;
  const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
  if (typeof bitmap.close === "function") bitmap.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
  if (!blob) throw new Error("could not encode image");
  const data = await blobToBase64(blob);
  return {
    data,
    mimeType: "image/jpeg",
    url: URL.createObjectURL(blob),
    width: targetWidth,
    height: targetHeight,
  };
}

function loadBitmap(file) {
  if (typeof createImageBitmap === "function") {
    return createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => loadImageElement(file));
  }
  return loadImageElement(file);
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("could not decode image"));
    };
    image.src = url;
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("could not read image"));
    reader.readAsDataURL(blob);
  });
}

function renderAttachments() {
  attachList.textContent = "";
  attachList.hidden = S.attachments.length === 0;
  S.attachments.forEach((image, index) => {
    const label = image.file ? `Remove ${image.name}` : "Remove image";
    const remove = h("button", { class: "attach-remove", type: "button", "aria-label": label }, "×");
    remove.addEventListener("click", () => {
      if (image.url) URL.revokeObjectURL(image.url);
      S.attachments.splice(S.attachments.indexOf(image), 1);
      image.request?.abort(); // the server deletes the partial file
      renderAttachments();
      updateSendState();
    });
    if (image.file) {
      attachList.append(renderFileChip(image, remove));
      return;
    }
    attachList.append(
      h(
        "div",
        { class: "attach-thumb" },
        h("img", { src: image.url, alt: `Attachment ${index + 1}` }),
        remove
      )
    );
  });
}

function renderQueue() {
  const rows = [];
  const add = (kind, label, items) => {
    for (const item of items || []) {
      const text = typeof item === "string" ? item : item?.message || item?.text || "";
      if (!text) continue;
      rows.push(h("div", { class: "qrow", dataset: { kind } }, h("b", {}, label), h("span", {}, oneLine(text, 220))));
    }
  };
  add("steer", "steer", S.queue.steering);
  add("follow-up", "follow-up", S.queue.followUp);
  queueList.textContent = "";
  queueList.hidden = rows.length === 0;
  for (const row of rows) queueList.append(row);
}

// ---------------------------------------------------------------- subagents
// The pi-subagents extension reports async fleet state through a setWidget line
// (`PI_SUBAGENT_ASYNC_JSON:`); foreground runs report through tool details. Both feed
// one local fleet so the dock card and the sheet show every worker, live.
const FLEET_ACTIVE = new Set(["running", "queued"]);
const FLEET_RETENTION_MS = 15 * 60 * 1000;

function mapFleetState(status, exitCode) {
  const raw = String(status || "").toLowerCase();
  if (["completed", "complete", "done", "success", "succeeded"].includes(raw)) return "done";
  if (["cancelled", "canceled", "aborted", "interrupted", "stopped"].includes(raw)) return "cancelled";
  if (["failed", "error", "timeout", "timed_out"].includes(raw)) return "error";
  if (["running", "queued", "pending", "starting"].includes(raw)) return "running";
  if (typeof exitCode === "number") return exitCode === 0 ? "done" : "error";
  return raw ? "running" : "queued";
}

function isFleetActive(run) {
  return FLEET_ACTIVE.has(run?.state);
}

function fleetRuns() {
  return [...S.fleet.values()];
}

const FLEET_TERMINAL = new Set(["done", "error", "cancelled"]);

function fleetMerge(key, patch) {
  if (!key) return;
  const current = S.fleet.get(key) || {};
  const next = { ...current, key };
  for (const [field, value] of Object.entries(patch || {})) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    // A bootstrap re-reads the launch record, which says "running" forever; never regress.
    if (field === "state" && FLEET_TERMINAL.has(current.state) && !FLEET_TERMINAL.has(value)) continue;
    next[field] = value;
  }
  if (!next.startedAt) next.startedAt = Date.now();
  S.fleet.set(key, next);
  scheduleFleetRender();
}

function ingestSubagentDetails(call, details, finishedAt) {
  if (!details || typeof details !== "object") return;
  const args = call?.arguments && typeof call.arguments === "object" ? call.arguments : {};
  const tasks = Array.isArray(args.tasks) ? args.tasks : [];
  const taskFor = (index) => {
    const entry = tasks[index];
    if (typeof entry === "string") return entry;
    if (entry && typeof entry.task === "string") return entry.task;
    return typeof args.task === "string" ? args.task : "";
  };

  if (details.asyncId) {
    fleetMerge(`async:${details.asyncId}`, {
      source: "async",
      runId: details.asyncId,
      toolCallId: call?.id,
      agent: typeof args.agent === "string" ? args.agent : "worker",
      task: typeof args.task === "string" ? args.task : "",
      state: "running",
      startedAt: details.startedAt,
    });
  }

  const updates =
    Array.isArray(details.progress) && details.progress.length
      ? details.progress
      : Array.isArray(details.results)
        ? details.results
        : [];
  updates.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const position = Number.isFinite(Number(item.index)) ? Number(item.index) : index;
    const progress = item.progress && typeof item.progress === "object" ? item.progress : item;
    fleetMerge(`fg:${call?.id || "run"}:${position}`, {
      source: "foreground",
      toolCallId: call?.id,
      runId: details.runId,
      agent: progress.agent || item.agent || "worker",
      task: taskFor(position) || (item.task && item.task !== "[prompt redacted]" ? item.task : ""),
      model: item.model || progress.model,
      thinking: item.thinking || progress.thinking,
      state: mapFleetState(progress.status, item.exitCode),
      toolCount: progress.toolCount ?? item.progressSummary?.toolCount ?? 0,
      turnCount: item.usage?.turns ?? progress.turnCount ?? 0,
      tokens: progress.tokens ?? item.progressSummary?.tokens ?? item.usage?.total ?? 0,
      durationMs: progress.durationMs ?? item.progressSummary?.durationMs ?? 0,
      startedAt: progress.startedAt || item.startedAt,
      lastActivityAt: progress.lastActivityAt || Date.now(),
      recentTools: Array.isArray(progress.recentTools) ? progress.recentTools : [],
      recentOutput: Array.isArray(progress.recentOutput) ? progress.recentOutput : [],
      finalOutput: item.finalOutput,
      exitCode: item.exitCode,
      endedAt: item.exitCode !== undefined ? finishedAt || Date.now() : undefined,
      startedAt:
        progress.startedAt ||
        item.startedAt ||
        (item.exitCode !== undefined && (progress.durationMs || item.progressSummary?.durationMs)
          ? (finishedAt || Date.now()) - (progress.durationMs || item.progressSummary?.durationMs)
          : undefined),
    });
  });
}

function ingestFleetSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.runs)) return;
  for (const run of snapshot.runs) {
    if (!run || !run.id) continue;
    const children = Array.isArray(run.children) ? run.children : [];
    const step = children.find((child) => child && child.kind === "step") || children[0] || {};
    fleetMerge(`async:${run.id}`, {
      source: "async",
      runId: run.id,
      agent: run.label || step.agent || "worker",
      model: step.model,
      thinking: step.thinking,
      state: mapFleetState(run.state),
      toolCount: run.activity?.toolCount ?? 0,
      turnCount: run.activity?.turnCount ?? 0,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      lastActivityAt: run.activity?.lastActivityAt || run.updatedAt,
      durationMs: run.endedAt && run.startedAt ? run.endedAt - run.startedAt : undefined,
    });
  }
}

function ingestSubagentMessage(message) {
  const runs = message?.details?.runs;
  if (!Array.isArray(runs) || !runs.length) return;
  const text = messageText(message);
  const output = (text.match(/^Output:\s*(.+)$/m) || [])[1] || "";
  for (const run of runs) {
    if (!run || !run.runId) continue;
    fleetMerge(`async:${run.runId}`, {
      source: "async",
      agent: run.agent,
      state: mapFleetState(run.status),
      durationMs: run.durationMs,
      finalOutput: output,
      endedAt: Date.now(),
    });
  }
}

function toolArgsFor(toolCallId) {
  for (const message of S.messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block && block.type === "toolCall" && block.id === toolCallId) return block.arguments || {};
    }
  }
  return {};
}

function hydrateFleet() {
  for (const message of S.messages) {
    if (message.role === "toolResult" && message.toolName === "subagent" && message.details) {
      ingestSubagentDetails(
        { id: message.toolCallId, name: "subagent", arguments: toolArgsFor(message.toolCallId) },
        message.details,
        message.timestamp
      );
    } else if (message.role === "custom") {
      ingestSubagentMessage(message);
    }
  }
}

function scheduleFleetRender() {
  if (S.fleetTimer) return;
  S.fleetTimer = requestAnimationFrame(() => {
    S.fleetTimer = 0;
    renderFleet();
    if (S.sheet?.refresh && Date.now() - S.fleetRefreshAt > 900) {
      S.fleetRefreshAt = Date.now();
      S.sheet.refresh();
    }
  });
}

function fleetStateLabel(run) {
  if (run.state === "done") return "done";
  if (run.state === "error") return run.exitCode !== undefined ? `exit ${run.exitCode}` : "failed";
  if (run.state === "cancelled") return "cancelled";
  return "running";
}

function fleetMeta(run) {
  return [
    run.model ? run.model.replace(/^[^/]+\//, "") : "",
    run.toolCount ? `${run.toolCount} ${run.toolCount === 1 ? "tool" : "tools"}` : "",
    run.tokens ? `${formatTokens(run.tokens)} tok` : "",
    run.durationMs ? formatDuration(run.durationMs) : "",
    isFleetActive(run) && run.lastActivityAt ? relativeTime(run.lastActivityAt) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function renderFleet() {
  if (!fleetEl) return;
  const runs = fleetRuns();
  const active = runs.filter(isFleetActive);
  const recent = runs.filter(
    (run) => !isFleetActive(run) && Date.now() - (run.endedAt || run.lastActivityAt || run.startedAt || 0) < FLEET_RETENTION_MS
  );
  const visible = (active.length ? active : recent).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));

  fleetEl.hidden = visible.length === 0;
  if (!visible.length) {
    fleetEl.textContent = "";
    fleetEl.dataset.signature = "";
    return;
  }

  const names = [...new Set(visible.map((run) => run.agent || "worker"))].slice(0, 4).join(", ");
  const count = active.length || visible.length;
  const title = active.length
    ? `${count} subagent${count === 1 ? "" : "s"} working`
    : `${count} subagent${count === 1 ? "" : "s"} · done`;
  const signature = `${title}|${names}`;
  if (fleetEl.dataset.signature === signature && fleetEl.firstElementChild) return;
  fleetEl.dataset.signature = signature;
  fleetEl.textContent = "";
  const button = h(
    "button",
    { class: "fleet-card", type: "button", "aria-haspopup": "dialog" },
    h("span", { class: "fleet-dot", dataset: { state: active.length ? "running" : "done" } }),
    h("span", { class: "fleet-main" }, h("span", { class: "fleet-title", text: title }), h("span", { class: "fleet-sub", text: names })),
    h("span", { class: "fleet-chev", html: ICONS.chevron, "aria-hidden": "true" })
  );
  button.addEventListener("click", openFleetSheet);
  fleetEl.append(button);
}

function openFleetSheet() {
  const state = openSheet({
    title: "Subagents",
    subtitle: "live worker status",
    body: h("div", { class: "fleet-list" }),
    actions: [{ label: "Close", class: "btn", onClick: closeSheet }],
  });
  state.refresh = () => {
    if (S.sheet === state) paintFleetList(state);
  };
  state.refresh();
}

function paintFleetList(state) {
  const runs = fleetRuns().sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  const active = runs.filter(isFleetActive).length;
  const subtitle = state.sheet.querySelector(".sheet-sub");
  if (subtitle) subtitle.textContent = runs.length ? `${active} working · ${runs.length} total` : "no workers yet";
  state.body.textContent = "";
  if (!runs.length) {
    state.body.append(h("div", { class: "sheet-note", text: "No subagent runs in this session." }));
    return;
  }
  for (const run of runs) {
    const row = h(
      "button",
      { class: "row fleet-row", type: "button", dataset: { state: run.state } },
      h("span", { class: "fleet-state-dot", dataset: { state: run.state } }),
      h(
        "span",
        { class: "row-main" },
        h(
          "span",
          { class: "row-title" },
          h("span", { text: run.agent || "worker" }),
          h("span", { class: "fleet-state", text: fleetStateLabel(run) })
        ),
        h("span", { class: "row-sub", text: fleetMeta(run) || "no activity yet" }),
        run.task ? h("span", { class: "fleet-task", text: oneLine(run.task, 120) }) : null
      ),
      h("span", { class: "row-chev", html: ICONS.chevron, "aria-hidden": "true" })
    );
    row.addEventListener("click", () => openFleetDetail(run.key));
    state.body.append(row);
  }
}

function openFleetDetail(key) {
  const run = S.fleet.get(key);
  if (!run) {
    showToast("that worker is no longer tracked", "warning");
    return;
  }
  const state = openSheet({
    title: `${run.agent || "worker"} · ${fleetStateLabel(run)}`,
    subtitle: run.task ? oneLine(run.task, 90) : "subagent",
    body: h("div", { class: "fleet-detail" }),
    actions: [
      { label: "Back", class: "btn", onClick: openFleetSheet },
      { label: "Close", class: "btn btn-primary", onClick: closeSheet },
    ],
  });
  state.refresh = () => {
    if (S.sheet === state) paintFleetDetail(state, key);
  };
  state.refresh();
}

function paintFleetDetail(state, key) {
  const run = S.fleet.get(key);
  state.body.textContent = "";
  if (!run) {
    state.body.append(h("div", { class: "sheet-note", text: "This worker is no longer tracked." }));
    return;
  }
  const header = h(
    "div",
    { class: "fleet-detail-head" },
    h("span", { class: "fleet-state-dot", dataset: { state: run.state } }),
    h("span", { class: "fleet-state", text: fleetStateLabel(run) }),
    h("span", { class: "fleet-detail-meta", text: fleetMeta(run) })
  );
  state.body.append(header);

  if (run.task) state.body.append(h("p", { class: "fleet-detail-task", text: run.task }));

  const facts = [
    ["agent", run.agent],
    ["model", run.model],
    ["thinking", run.thinking],
    ["run", run.runId || run.toolCallId],
    ["turns", run.turnCount ? String(run.turnCount) : ""],
    ["tools", run.toolCount ? String(run.toolCount) : ""],
    ["tokens", run.tokens ? `${formatTokens(run.tokens)} (${run.tokens})` : ""],
    ["started", run.startedAt ? relativeTime(run.startedAt) : ""],
    ["active", run.lastActivityAt && isFleetActive(run) ? relativeTime(run.lastActivityAt) : ""],
  ].filter(([, value]) => value);
  if (facts.length) {
    const grid = h("dl", { class: "fleet-facts" });
    for (const [label, value] of facts) {
      grid.append(h("dt", { text: label }), h("dd", { text: String(value) }));
    }
    state.body.append(grid);
  }

  const recent = Array.isArray(run.recentTools) ? run.recentTools.slice(-8) : [];
  if (recent.length) {
    state.body.append(h("div", { class: "sheet-section", text: "recent tools" }));
    const list = h("div", { class: "fleet-tools" });
    for (const entry of recent) {
      list.append(
        h(
          "div",
          { class: "fleet-tool" },
          h("span", { text: entry?.tool || "tool" }),
          h("span", { class: "fleet-tool-arg", text: oneLine(entry?.args, 100) })
        )
      );
    }
    state.body.append(list);
  }

  const output = String(run.finalOutput || (Array.isArray(run.recentOutput) ? run.recentOutput.slice(-12).join("\n") : "")).trim();
  if (output) {
    state.body.append(h("div", { class: "sheet-section", text: isFleetActive(run) ? "recent output" : "output" }));
    state.body.append(h("pre", { class: "fleet-output", text: output }));
  }

  if (isFleetActive(run)) {
    state.body.append(h("div", { class: "sheet-note", text: "This card updates while the worker runs." }));
  }
}

function renderSubagentNotice(message) {
  const runs = Array.isArray(message.details?.runs) ? message.details.runs : [];
  const text = messageText(message).trim();
  const output = (text.match(/^Output:\s*(.+)$/m) || [])[1] || "";
  const headline = output || (text.match(/^Background task completed:.*$/m) || [])[0] || oneLine(text, 150);
  const meta = runs.map((run) => [run.agent, run.status, formatDuration(run.durationMs)].filter(Boolean).join(" · ")).join(" / ");

  const node = h("div", { class: "notice worker-notice" });
  const head = h(
    "div",
    { class: "worker-notice-head" },
    h("span", { class: "notice-tag", text: CUSTOM_LABELS[message.customType] || "worker" }),
    meta ? h("span", { class: "worker-notice-meta", text: meta }) : null
  );
  if (runs.length) {
    const view = h("button", { class: "notice-view", type: "button" }, "View");
    view.addEventListener("click", () => openFleetDetail(`async:${runs[0].runId}`));
    head.append(view);
  }
  node.append(head);
  if (headline) node.append(h("div", { class: "worker-notice-line", text: oneLine(headline, 180) }));
  if (text) {
    const more = h("details", { class: "notice-details" });
    more.append(h("summary", { text: "Full report" }), h("div", { class: "prose", html: renderMarkdown(text) }));
    node.append(more);
  }
  return node;
}

// ---------------------------------------------------------------- clipboard
async function copyText(text) {
  const value = String(text ?? "");
  if (!value) return false;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = h("textarea", { style: "position:fixed;top:-1000px;opacity:0" });
    area.value = value;
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function flashLabel(button, label) {
  const original = button.textContent;
  button.dataset.copied = "true";
  button.textContent = label;
  window.setTimeout(() => {
    button.dataset.copied = "false";
    button.textContent = original;
  }, 1300);
}

function onTranscriptClick(event) {
  const copy = event.target.closest(".code-copy");
  if (copy) {
    const code = copy.closest(".codeblock")?.querySelector("pre.code code")?.textContent || "";
    copyText(code).then((ok) => ok && flashLabel(copy, "copied"));
    return;
  }
}

// Android's back gesture should close what is on top, not leave the app.
function watchBack(close) {
  if (!("CloseWatcher" in window)) return null;
  const watcher = new CloseWatcher();
  watcher.onclose = close;
  return watcher;
}

let viewerWatcher = null;
function openViewer(src) {
  viewerImg.src = src;
  viewer.hidden = false;
  viewerWatcher = watchBack(closeViewer);
  $("viewerClose").focus({ preventScroll: true });
}

function closeViewer() {
  viewerWatcher?.destroy();
  viewerWatcher = null;
  viewer.hidden = true;
  viewerImg.removeAttribute("src");
}

// ------------------------------------------------------------------ sheets
function trapSheetFocus(event) {
  if (event.key !== "Tab") return;
  const sheet = event.currentTarget;
  const focusables = [...sheet.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select, [tabindex]:not([tabindex="-1"])')]
    .filter((element) => element.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function closeSheet() {
  const root = sheetRoot;
  const current = S.sheet;
  S.sheet = null;
  current?.watcher?.destroy();
  current?.onClose?.();
  S.sheetGen += 1;
  const generation = S.sheetGen;
  if (!root.childElementCount) return;
  root.classList.remove("open");
  // A sheet that was dragged continues from where the finger left it.
  current?.sheet.style.removeProperty("transform");
  current?.sheet.classList.remove("dragging");
  window.setTimeout(() => {
    if (generation === S.sheetGen && !S.sheet) root.textContent = "";
  }, 200);
  if (current?.previous && typeof current.previous.focus === "function") {
    try {
      current.previous.focus({ preventScroll: true });
    } catch {
      /* element gone */
    }
  }
  window.setTimeout(queueDialogs, 230);
}

function openSheet({ title, subtitle, kicker, body, actions, logo = false, dialog = false }) {
  closeSheet();
  const root = sheetRoot;
  root.textContent = "";
  root.classList.remove("open");

  const headings = h("div", { class: "sheet-headings" });
  if (logo) {
    const mark = $("mark").cloneNode(true);
    mark.removeAttribute("id");
    headings.append(mark);
  }
  if (kicker) headings.append(h("div", { class: "dialog-kicker", text: kicker }));
  headings.append(h("h2", { class: "sheet-title", id: "sheetTitle", text: title }));
  if (subtitle) headings.append(h("p", { class: "sheet-sub", text: subtitle }));

  const head = h("div", { class: "sheet-head" }, headings);
  if (!dialog) head.append(h("div", { class: "sheet-grip", "aria-hidden": "true" }));
  let closeBtn = null;
  if (!dialog) {
    closeBtn = h("button", { class: "sheet-close", type: "button", "aria-label": "Close" }, h("span", { html: ICONS.x }));
    head.append(closeBtn);
  }

  const bodyEl = h("div", { class: "sheet-body" });
  if (body) appendAll(bodyEl, [body]);

  const sheet = h("section", {
    class: dialog ? "sheet sheet-dialog" : "sheet",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "sheetTitle",
  });
  sheet.append(head);
  if (body) sheet.append(bodyEl);

  if (actions && actions.length) {
    const row = h("div", { class: "sheet-actions" });
    for (const action of actions) {
      const button = h("button", { class: action.class || "btn", type: "button", disabled: action.disabled }, action.label);
      button.addEventListener("click", () => action.onClick?.());
      row.append(button);
    }
    sheet.append(row);
  }

  const scrim = h("div", { class: "scrim" });
  // Lifting the finger that held a chat must not close the menu it just opened.
  const openedAt = performance.now();
  if (!dialog) scrim.addEventListener("click", () => performance.now() - openedAt > 350 && closeSheet());

  root.append(scrim, sheet);
  const previous = document.activeElement;
  // Questions from pi stay put: a stray back gesture must not answer them.
  const state = { sheet, body: bodyEl, close: closeSheet, previous, dialog, watcher: dialog ? null : watchBack(closeSheet) };
  S.sheet = state;
  if (!dialog) dragToClose(sheet, head, scrim);

  if (closeBtn) closeBtn.addEventListener("click", closeSheet);
  sheet.addEventListener("keydown", trapSheetFocus);

  requestAnimationFrame(() => {
    if (S.sheet === state) root.classList.add("open");
  });

  const focusTarget =
    sheet.querySelector("[data-autofocus]") ||
    // Sheets with a text field normally focus it; `data-no-autofocus` keeps the phone keyboard
    // down for pickers whose field is only edited occasionally.
    sheet.querySelector(".field:not([data-no-autofocus])") ||
    (dialog ? sheet.querySelector(".sheet-actions .btn:not(.btn-primary)") : null) ||
    sheet.querySelector(".sheet-actions .btn-primary") ||
    closeBtn ||
    sheet;
  window.setTimeout(() => {
    if (S.sheet === state && focusTarget && typeof focusTarget.focus === "function") {
      focusTarget.focus({ preventScroll: true });
    }
  }, 40);

  return state;
}

// The handle and title pull the sheet down, like any native bottom sheet.
function dragToClose(sheet, head, scrim) {
  let startY = 0;
  let lastY = 0;
  let lastAt = 0;
  let speed = 0;
  let pointer = null;
  const down = (event) => {
    if (event.button || event.target.closest("button, input, a") || window.innerWidth >= 720) return;
    pointer = event.pointerId;
    startY = lastY = event.clientY;
    lastAt = event.timeStamp;
    speed = 0;
    head.setPointerCapture?.(pointer);
  };
  const move = (event) => {
    if (event.pointerId !== pointer) return;
    const distance = Math.max(0, event.clientY - startY);
    speed = (event.clientY - lastY) / Math.max(1, event.timeStamp - lastAt);
    lastY = event.clientY;
    lastAt = event.timeStamp;
    sheet.classList.add("dragging");
    sheet.style.transform = `translateY(${distance}px)`;
    scrim.style.opacity = String(Math.max(0, 1 - distance / sheet.offsetHeight));
  };
  const up = (event) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    const distance = lastY - startY;
    scrim.style.removeProperty("opacity");
    if (event.type === "pointerup" && (distance > sheet.offsetHeight * 0.32 || (distance > 24 && speed > 0.55))) {
      closeSheet();
      return;
    }
    sheet.classList.remove("dragging");
    sheet.style.removeProperty("transform");
  };
  head.addEventListener("pointerdown", down);
  head.addEventListener("pointermove", move);
  head.addEventListener("pointerup", up);
  head.addEventListener("pointercancel", up);
}

function sheetLoading(text = "loading…") {
  return h("div", { class: "sheet-loading", text });
}

// -------------------------------------------------------------- pickers
function openModelSheet() {
  const current = currentModel();
  const currentId = current ? current.id || current.modelId : "";
  const body = h("div");
  if (!S.models.length) body.append(h("div", { class: "sheet-note", text: "No models were reported by pi." }));
  const byProvider = new Map();
  for (const model of S.models) {
    const provider = model.provider || "models";
    if (!byProvider.has(provider)) byProvider.set(provider, []);
    byProvider.get(provider).push(model);
  }
  const providers = [...byProvider].sort(([a], [b]) => Number(b === current?.provider) - Number(a === current?.provider));
  for (const [provider, models] of providers) {
    const group = h("div", { class: "model-group" }, h("div", { class: "sheet-section sheet-section-path", text: provider }));
    body.append(group);
    models.sort((a, b) => Number((b.id || b.modelId) === currentId) - Number((a.id || a.modelId) === currentId));
    for (const model of models) {
      const id = model.id || model.modelId;
      const selected = current && current.provider === model.provider && (current.id || current.modelId) === id;
      const row = h(
        "button",
        {
          class: "row",
          type: "button",
          "aria-selected": String(Boolean(selected)),
          dataset: { search: `${provider} ${id} ${model.name || ""}`.toLowerCase() },
        },
        h("span", { class: "row-main" },
          h("span", { class: "row-title", text: model.name || id }),
          h("span", { class: "row-sub", text: model.name && model.name !== id ? id : model.provider })
        ),
        model.contextWindow ? h("span", { class: "row-side", text: `${formatTokens(model.contextWindow)}` }) : null,
        h("span", { class: "row-check", html: ICONS.check })
      );
      row.addEventListener("click", async () => {
        try {
          const response = await api("POST", "/api/model", { provider: model.provider, modelId: id });
          S.state.model = response?.model || model;
          renderHeader();
          renderStatus();
          closeSheet();
          showToast(`Switched to ${model.name || id}`, "success");
          // The context window and thinking levels belong to the new model.
          window.setTimeout(() => refreshBootstrap({ quiet: true }), 250);
        } catch (error) {
          showToast(error.message || "could not switch model", "error");
        }
      });
      group.append(row);
    }
  }
  const parts = [body];
  if (S.models.length > 8) {
    const none = h("div", { class: "sheet-note", text: "No model matches that.", hidden: true });
    const filter = h("input", {
      class: "field model-filter",
      type: "search",
      placeholder: `Search ${S.models.length} models`,
      "aria-label": "Search models",
      autocomplete: "off",
      autocapitalize: "off",
      spellcheck: "false",
      enterkeyhint: "search",
      "data-no-autofocus": "1",
    });
    filter.addEventListener("input", () => {
      const words = filter.value.toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      for (const group of body.children) {
        let any = false;
        for (const row of group.querySelectorAll(".row")) {
          const hit = words.every((word) => row.dataset.search.includes(word));
          row.hidden = !hit;
          if (hit) any = true;
        }
        group.hidden = !any;
        if (any) shown += 1;
      }
      none.hidden = shown > 0;
    });
    parts.unshift(filter);
    parts.push(none);
  }
  openSheet({ title: "Model", subtitle: "Used from your next message on.", body: parts });
}

const THINKING = {
  off: ["Off", "Answers right away."],
  minimal: ["Minimal", "A quick check before answering."],
  low: ["Low", "A little thought for small edits."],
  medium: ["Medium", "A good balance for everyday work."],
  high: ["High", "Takes longer on harder problems."],
  xhigh: ["Extra high", "For stubborn bugs. Much slower."],
  max: ["Max", "Slowest, and uses the most tokens."],
};

function thinkingName(level) {
  return THINKING[level]?.[0] || level.charAt(0).toUpperCase() + level.slice(1);
}

function openThinkingSheet() {
  const levels = S.thinkingLevels.length ? S.thinkingLevels : ["off", "low", "medium", "high"];
  const last = Math.max(1, levels.length - 1);
  let saved = Math.max(0, levels.indexOf(S.state.thinkingLevel));
  let shown = -1;
  let dragging = false;
  let frame = 0;

  const dots = levels.map((_, index) => h("i", { style: `--at:${index / last}` }));
  const slider = h("input", { type: "range", min: 0, max: last, step: "any", "aria-label": "Thinking level", "data-autofocus": "1" });
  const track = h("div", { class: "think-track" }, h("div", { class: "think-line", "aria-hidden": "true" }, h("span")), dots, slider);
  // The heading says what the thumb is on, so there is nothing else to read.
  const { sheet } = openSheet({
    title: " ",
    subtitle: " ",
    body: h("div", { class: "think" }, track, h("div", { class: "think-ends", "aria-hidden": "true" }, h("span", { text: "Faster" }), h("span", { text: "Deeper" }))),
  });
  const heading = sheet.querySelector(".sheet-headings");
  heading.setAttribute("aria-live", "polite");
  slider.disabled = levels.length < 2;

  const place = (position) => {
    slider.value = position;
    track.style.setProperty("--fill", position / last);
  };
  const show = (index) => {
    if (index === shown) return;
    const from = shown;
    shown = index;
    const level = levels[index];
    slider.setAttribute("aria-valuetext", thinkingName(level));
    heading.querySelector(".sheet-title").textContent = level === "off" ? "No thinking" : `${thinkingName(level)} thinking`;
    heading.querySelector(".sheet-sub").textContent = THINKING[level]?.[1] || "";
    if (from < 0) return;
    buzz();
    // The words arrive from the side the thumb is heading to.
    if (!reducedMotion.matches) {
      heading.animate([{ opacity: 0, transform: `translateX(${index > from ? 14 : -14}px)` }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.2, .8, .2, 1)" });
    }
  };
  // The thumb follows the finger freely, then settles on the nearest level.
  const settle = (index) => {
    cancelAnimationFrame(frame);
    const from = Number(slider.value);
    const start = performance.now();
    const step = (now) => {
      const t = reducedMotion.matches ? 1 : Math.min(1, (now - start) / 160);
      place(from + (index - from) * (1 - (1 - t) ** 3));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    step(start);
  };
  const save = async (index) => {
    show(index);
    settle(index);
    if (index === saved) return;
    const before = saved;
    saved = index;
    try {
      const response = await api("POST", "/api/thinking", { level: levels[index] });
      S.state.thinkingLevel = response?.level || levels[index];
      renderStatus();
    } catch (error) {
      saved = before;
      show(before);
      settle(before);
      showToast(error.message || "could not change the thinking level", "error");
    }
  };

  slider.addEventListener("pointerdown", () => {
    dragging = true;
    cancelAnimationFrame(frame);
  });
  slider.addEventListener("input", () => {
    track.style.setProperty("--fill", slider.value / last);
    if (dragging) show(Math.round(slider.value));
  });
  slider.addEventListener("change", () => {
    const value = Number(slider.value);
    // A screen reader nudges by a small amount; that still means one level up or down.
    const index = dragging ? Math.round(value) : saved + Math.sign(value - saved);
    dragging = false;
    void save(clamp(index, 0, last));
  });
  slider.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -last, End: last }[event.key];
    if (!step) return;
    event.preventDefault();
    void save(clamp(shown + step, 0, last));
  });

  place(saved);
  show(saved);
}

const CONTEXT_PARTS = [
  ["setup", "pi’s instructions and tools"],
  ["you", "Your messages"],
  ["thinking", "pi’s thinking"],
  ["replies", "pi’s answers"],
  ["tools", "Tool calls and results"],
  ["free", "Free"],
];

function openContextSheet() {
  const { used, window: size, free, parts } = contextBreakdown(S.demo?.context(S.state.sessionFile) || S.messages, S.stats.contextUsage);
  const total = Math.max(size, used, 1);
  const share = (tokens) => {
    const percent = (tokens / total) * 100;
    return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`;
  };
  const bar = h("div", { class: "ctx-bar", "aria-hidden": "true" });
  const legend = h("div", { class: "ctx-legend" });
  const chart = h("div", { class: "ctx" }, bar, legend);
  const pick = (id) => {
    const next = chart.dataset.pick === id ? "" : id;
    chart.dataset.pick = next;
    for (const node of chart.querySelectorAll("[data-part]")) node.classList.toggle("dim", Boolean(next) && node.dataset.part !== next);
    for (const row of legend.children) row.setAttribute("aria-pressed", String(row.dataset.part === next));
  };
  for (const [id, label] of CONTEXT_PARTS) {
    const tokens = id === "free" ? free : parts[id];
    if (id === "free" && !size) continue;
    if (tokens > 0) {
      bar.append(h("span", { dataset: { part: id }, style: `flex-grow:${tokens / total}`, title: `${label}: ${formatTokens(tokens)}`, onclick: () => pick(id) }));
    }
    legend.append(
      h(
        "button",
        { type: "button", dataset: { part: id }, "aria-pressed": "false", onclick: () => pick(id) },
        h("i", { "aria-hidden": "true" }),
        h("span", { class: "ctx-label", text: label }),
        h("span", { class: "ctx-tokens", text: formatTokens(tokens) }),
        h("span", { class: "ctx-share", text: size ? share(tokens) : "" })
      )
    );
  }

  openSheet({
    title: "Context",
    subtitle: size ? `${formatTokens(used)} of ${formatTokens(size)} tokens used. A full context means pi has to forget older messages.` : "How much of the conversation pi still has in mind.",
    body: [
      chart,
      h("p", { class: "sheet-note", text: `The total comes from pi, the split is an estimate. This chat has cost ${formatCost(S.stats.cost)} so far.` }),
    ],
    actions: [
      { label: "Close", class: "btn", onClick: closeSheet },
      { label: "Shorten chat", class: "btn btn-primary", onClick: openCompactSheet },
    ],
  });
}

function openCompactSheet() {
  const field = h("textarea", { class: "field", placeholder: "For example: keep the list of open bugs", rows: 4 });
  openSheet({
    title: "Shorten this chat",
    subtitle: "pi replaces the older messages with a summary, so it has room to keep going.",
    body: [h("label", { class: "field-label", text: "What to keep in mind (optional)" }), field],
    actions: [
      { label: "Cancel", class: "btn", onClick: closeSheet },
      {
        label: "Shorten",
        class: "btn btn-primary",
        onClick: async () => {
          const instructions = field.value.trim();
          try {
            await api("POST", "/api/compact", instructions ? { instructions } : {});
            closeSheet();
            showToast("shortening the chat…", "info");
          } catch (error) {
            showToast(error.message || "the chat could not be shortened", "error");
          }
        },
      },
    ],
  });
}

function resetConversation() {
  S.messages = [];
  S.live = null;
  S.streaming = false;
  S.tools.clear();
  S.openTools.clear();
  S.fleet.clear();
  renderAll();
}

// ------------------------------------------------------------------- pages
// Chats and settings cover the conversation. They stack, so going back returns to the one before.
function openPage({ id, title, from = "left", actions = [], body = [] }) {
  const root = $("pageRoot");
  const back = h("button", { class: "icon-btn", type: "button", "aria-label": "Back", html: ICONS.back });
  const bodyEl = h("div", { class: "page-body" }, body);
  const node = h(
    "section",
    { class: `page page-from-${from}`, role: "dialog", "aria-modal": "true", "aria-labelledby": `page-${id}`, tabindex: "-1" },
    h("header", { class: "page-head" }, back, h("h2", { class: "page-title", id: `page-${id}`, text: title }), actions),
    bodyEl
  );
  const page = { id, node, body: bodyEl, previous: document.activeElement, update: null };
  page.watcher = watchBack(() => closePage(page));
  back.addEventListener("click", () => closePage(page));
  const below = S.pages.at(-1);
  if (below) below.node.inert = true;
  S.pages.push(page);
  setBehindPages(true);
  root.append(node);
  void node.offsetWidth; // the slide needs a first position to start from
  root.classList.add("open");
  node.classList.add("open");
  node.focus({ preventScroll: true });
  return page;
}

function closePage(page) {
  const index = S.pages.indexOf(page);
  if (index < 0) return;
  for (const item of S.pages.splice(index)) {
    item.watcher?.destroy();
    item.node.classList.remove("open");
    item.node.inert = true;
    window.setTimeout(() => item.node.remove(), 260);
  }
  const below = S.pages.at(-1);
  if (below) below.node.inert = false;
  else {
    $("pageRoot").classList.remove("open");
    setBehindPages(false);
  }
  if (page.previous?.isConnected) page.previous.focus({ preventScroll: true });
}

function closePages() {
  if (S.pages.length) closePage(S.pages[0]);
}

function setBehindPages(behind) {
  for (const node of [document.querySelector(".topbar"), transcript, $("dock")]) node.inert = behind;
}

/** A tappable line: icon, title, optional second line, value and arrow. */
function rowButton({ icon, title, sub, value, chevron = false, danger = false, onClick }) {
  return h(
    "button",
    { class: danger ? "row row-danger" : "row", type: "button", onclick: onClick },
    icon ? h("span", { class: "row-icon", html: icon }) : null,
    h("span", { class: "row-main" }, h("span", { class: "row-title", text: title }), sub ? h("span", { class: "row-sub", text: sub }) : null),
    value ? h("span", { class: "row-value", text: value }) : null,
    chevron ? h("span", { class: "row-chev", html: ICONS.chevron }) : null
  );
}

/** Touch and hold, or right-click. The tap that ends a hold does not also open the row. */
function onHold(node, action) {
  let timer = 0;
  let held = false;
  let x = 0;
  let y = 0;
  const cancel = () => {
    window.clearTimeout(timer);
    timer = 0;
  };
  node.addEventListener("pointerdown", (event) => {
    held = false;
    if (event.button) return;
    x = event.clientX;
    y = event.clientY;
    timer = window.setTimeout(() => {
      timer = 0;
      held = true;
      buzz(12);
      action();
    }, 450);
  });
  node.addEventListener("pointermove", (event) => {
    if (timer && Math.hypot(event.clientX - x, event.clientY - y) > 10) cancel();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) node.addEventListener(type, cancel);
  node.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const touching = timer !== 0;
    cancel();
    if (held) return;
    held = touching;
    action();
  });
  node.addEventListener(
    "click",
    (event) => {
      if (!held) return;
      held = false;
      event.stopImmediatePropagation();
    },
    true
  );
}

function buzz(ms = 6) {
  if (prefs.get("vibrate")) navigator.vibrate?.(ms);
}

// ------------------------------------------------------------------- chats
function chatGroup(timestamp) {
  const today = new Date().setHours(0, 0, 0, 0);
  const days = Math.ceil((today - timestamp) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days <= 7) return "Last 7 days";
  if (days <= 30) return "Last 30 days";
  const date = new Date(timestamp);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString([], { month: "long", year });
}

function chatTime(timestamp) {
  const date = new Date(timestamp);
  const days = Math.ceil((new Date().setHours(0, 0, 0, 0) - timestamp) / 86_400_000);
  if (days <= 1) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (days <= 7) return date.toLocaleDateString([], { weekday: "short" });
  return date.toLocaleDateString([], { day: "numeric", month: "short" });
}

function folderName(cwd) {
  const short = shortPath(cwd);
  return short === "~" ? "Home" : basename(short);
}

function openChatsPage() {
  if (S.pages.some((page) => page.id === "chats")) return;
  const search = h("input", {
    class: "field",
    type: "search",
    placeholder: "Search",
    "aria-label": "Search chats",
    autocomplete: "off",
    autocapitalize: "off",
    spellcheck: "false",
    enterkeyhint: "search",
  });
  const list = h("div", { class: "chat-list" });
  const page = openPage({
    id: "chats",
    title: "Chats",
    actions: [
      h("button", { class: "icon-btn", type: "button", "aria-label": "Settings", html: ICONS.gear, onclick: openSettingsPage }),
      h("button", { class: "icon-btn", type: "button", "aria-label": "New chat", html: ICONS.plus, onclick: newChat }),
    ],
    body: [h("div", { class: "search" }, h("span", { html: ICONS.search }), search), list],
  });

  const draw = () => {
    list.textContent = "";
    if (!S.chats) {
      list.append(h("p", { class: "sheet-note", text: page.error || "Loading chats…" }));
      return;
    }
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = S.chats.filter((chat) => {
      const text = `${chat.name} ${chat.preview || ""} ${shortPath(chat.cwd)}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
    if (!found.length) {
      list.append(h("p", { class: "sheet-note", text: words.length ? "No chats match that." : "No chats yet. Tap + to start one." }));
      return;
    }
    let group = "";
    for (const chat of found) {
      const next = chatGroup(chat.mtime);
      if (next !== group) list.append(h("h3", { class: "chat-group", text: next }));
      group = next;
      list.append(chatRow(chat, load));
    }
    if (!words.length) list.append(h("p", { class: "chat-hint", text: "Hold a chat to rename or delete it." }));
  };
  const load = async () => {
    try {
      const response = await api("GET", "/api/sessions");
      const folders = Array.isArray(response?.folders) ? response.folders : [{ cwd: response?.cwd, sessions: response?.sessions }];
      S.chats = folders
        .flatMap((folder) => (folder.sessions || []).map((chat) => ({ ...chat, cwd: chat.cwd || folder.cwd || "" })))
        .sort((a, b) => b.mtime - a.mtime);
    } catch (error) {
      if (error.status === 401) return showLogin();
      page.error = "The chats could not be loaded. Check the connection and try again.";
    }
    draw();
  };
  let streaming = S.streaming;
  page.update = () => {
    if (streaming === S.streaming) return;
    streaming = S.streaming;
    draw();
  };
  search.addEventListener("input", draw);
  draw();
  void load();
}

function chatRow(chat, reload) {
  const current = chat.path === S.state.sessionFile;
  const working = current && S.streaming;
  const preview = h("span", { class: "chat-preview", text: working ? "Working…" : chat.preview || "No messages yet" });
  const row = h(
    "button",
    { class: working ? "chat chat-working" : "chat", type: "button", "aria-current": current ? "true" : null },
    h("span", { class: "chat-line" }, h("span", { class: "chat-name", text: chat.name || "New chat" }), h("span", { class: "chat-time", text: chatTime(chat.mtime) })),
    h("span", { class: "chat-line" }, preview, h("span", { class: "chat-folder", text: folderName(chat.cwd) }))
  );
  onHold(row, () => openChatMenu(chat, reload));
  row.addEventListener("click", () => openChat(chat, preview));
  return row;
}

let switching = false;
async function openChat(chat, preview) {
  if (switching) return;
  if (chat.path === S.state.sessionFile) {
    closePages();
    return;
  }
  if (!(await finishRun("Open another chat?"))) return;
  switching = true;
  const before = preview.textContent;
  // Another folder means pi restarts there, which takes a moment.
  preview.textContent = "Opening…";
  try {
    await api("POST", "/api/open-session", { path: chat.path });
    resetConversation();
    await refreshBootstrap({ quiet: true });
    closePages();
  } catch (error) {
    preview.textContent = before;
    showToast(error.message || "could not open that chat", "error");
  } finally {
    switching = false;
  }
}

async function newChat() {
  if (switching) return;
  if (!S.messages.length && !S.streaming) {
    closePages();
    return;
  }
  if (!(await finishRun("Start a new chat?"))) return;
  switching = true;
  try {
    const response = await api("POST", "/api/new-session", {});
    if (response?.cancelled) {
      showToast("an extension kept this chat open", "warning");
      return;
    }
    resetConversation();
    await refreshBootstrap({ quiet: true });
    closePages();
  } catch (error) {
    showToast(error.message || "could not start a new chat", "error");
  } finally {
    switching = false;
  }
}

/** Leaving a chat stops pi, so ask first. Resolves false when the user would rather wait. */
function finishRun(title) {
  if (!S.streaming) return Promise.resolve(true);
  return new Promise((resolve) => {
    const sheet = openSheet({
      title,
      subtitle: "pi is still working in this chat and would have to stop.",
      actions: [
        { label: "Keep working", class: "btn", onClick: closeSheet },
        {
          label: "Stop pi",
          class: "btn btn-primary",
          onClick: async () => {
            sheet.onClose = null;
            closeSheet();
            await abortRun();
            for (let tries = 0; S.streaming && tries < 50; tries++) await new Promise((next) => setTimeout(next, 100));
            if (S.streaming) showToast("pi has not stopped yet, try again in a moment", "warning");
            resolve(!S.streaming);
          },
        },
      ],
    });
    sheet.onClose = () => resolve(false);
  });
}

function openChatMenu(chat, reload) {
  openSheet({
    title: chat.name || "New chat",
    subtitle: shortPath(chat.cwd),
    body: [
      rowButton({ icon: ICONS.pencil, title: "Rename", onClick: () => openRenameSheet(chat, reload) }),
      rowButton({ icon: ICONS.trash, title: "Delete", danger: true, onClick: () => openDeleteChatSheet(chat, reload) }),
    ],
  });
}

function openRenameSheet(chat, reload) {
  const field = h("input", { class: "field", type: "text", value: chat.name, maxlength: 120, "aria-label": "Name", autocomplete: "off", enterkeyhint: "done" });
  const errorEl = h("p", { class: "field-error", role: "alert", hidden: true });
  const save = async () => {
    const name = field.value.trim();
    if (!name) return;
    try {
      await api("POST", "/api/rename-session", { path: chat.path, name });
      if (chat.path === S.state.sessionFile) {
        S.state.sessionName = name;
        renderHeader();
      }
      closeSheet();
      void reload();
    } catch (error) {
      errorEl.textContent = error.message || "could not rename the chat";
      errorEl.hidden = false;
    }
  };
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void save();
  });
  openSheet({
    title: "Rename chat",
    body: [field, errorEl],
    actions: [
      { label: "Cancel", class: "btn", onClick: closeSheet },
      { label: "Save", class: "btn btn-primary", onClick: save },
    ],
  });
  field.select();
}

function openDeleteChatSheet(chat, reload) {
  openSheet({
    title: "Delete this chat?",
    subtitle: `“${chat.name || "New chat"}” leaves the list. Its file moves to ~/.pi-mobile/deleted-chats on your computer.`,
    actions: [
      { label: "Cancel", class: "btn", onClick: closeSheet },
      {
        label: "Delete",
        class: "btn btn-danger",
        onClick: async () => {
          closeSheet();
          try {
            const { wasOpen } = await api("POST", "/api/delete-session", { path: chat.path });
            if (wasOpen) {
              resetConversation();
              await refreshBootstrap({ quiet: true });
            }
            void reload();
          } catch (error) {
            showToast(error.message || "could not delete the chat", "error");
          }
        },
      },
    ],
  });
}

// ---------------------------------------------------------------- settings
function choiceRow(title, name, options) {
  const group = h("div", { class: "choice", role: "radiogroup", "aria-label": title });
  for (const [value, label] of options) {
    const button = h("button", { type: "button", role: "radio", "aria-checked": String(prefs.get(name) === value), text: label });
    button.addEventListener("click", () => {
      prefs.set(name, value);
      for (const other of group.children) other.setAttribute("aria-checked", String(other === button));
    });
    group.append(button);
  }
  return h("div", { class: "setting" }, h("span", { class: "row-title", text: title }), group);
}

function switchRow(title, sub, on, onChange) {
  const row = h(
    "button",
    { class: "row", type: "button", role: "switch", "aria-checked": String(Boolean(on)) },
    h("span", { class: "row-main" }, h("span", { class: "row-title", text: title }), sub ? h("span", { class: "row-sub", text: sub }) : null),
    h("span", { class: "switch", "aria-hidden": "true" })
  );
  row.addEventListener("click", async () => {
    const next = row.getAttribute("aria-checked") !== "true";
    row.setAttribute("aria-checked", String(next));
    try {
      await onChange(next);
    } catch (error) {
      row.setAttribute("aria-checked", String(!next));
      showToast(error.message || "that setting could not be saved", "error");
    }
  });
  return row;
}

function openSettingsPage() {
  const page = openPage({ id: "settings", title: "Settings", from: "right" });
  let uploads = null;
  const group = (title, ...rows) => h("section", { class: "setting-group" }, h("h3", { text: title }), h("div", { class: "card" }, rows));
  const draw = () => {
    const level = S.state.thinkingLevel;
    page.body.textContent = "";
    appendAll(page.body, [
      group(
        "Look",
        choiceRow("Theme", "theme", [["system", "Auto"], ["light", "Light"], ["dark", "Dark"]]),
        choiceRow("Text size", "text", [["small", "Small"], ["normal", "Normal"], ["large", "Large"]])
      ),
      group(
        "Writing",
        switchRow("Enter sends the message", "Off: Enter starts a new line", prefs.get("enterSends"), (on) => {
          prefs.set("enterSends", on);
          applyEnterKey();
        }),
        navigator.vibrate
          ? switchRow("Vibration", "A light tap when you slide or hold", prefs.get("vibrate"), (on) => {
              prefs.set("vibrate", on);
              buzz(12);
            })
          : null
      ),
      group(
        "pi",
        rowButton({ title: "Model", value: modelLabel(), chevron: true, onClick: openModelSheet }),
        rowButton({ title: "Thinking", value: level ? thinkingName(level) : "", chevron: true, onClick: openThinkingSheet }),
        switchRow(
          "Shorten long chats",
          "pi sums up older messages when the context is nearly full. This also applies to pi on your computer.",
          S.state.autoCompactionEnabled !== false,
          async (enabled) => {
            await api("POST", "/api/auto-compaction", { enabled });
            S.state.autoCompactionEnabled = enabled;
          }
        )
      ),
      group(
        "Your computer",
        rowButton({
          title: "Uploaded files",
          sub: "Kept in ~/.pi-mobile/uploads",
          value: uploads ? (uploads.count ? `${uploads.count} · ${formatBytes(uploads.bytes)}` : "None") : "",
          chevron: Boolean(uploads?.count),
          onClick: () => uploads?.count && openClearUploadsSheet(uploads, load),
        }),
        h("div", { class: "row" }, h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Connected to" })), h("span", { class: "row-value", text: location.hostname })),
        h("div", { class: "row" }, h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Version" })), h("span", { class: "row-value", text: S.version || "–" })),
        rowButton({ title: "Sign out", danger: true, onClick: openSignOutSheet })
      ),
    ]);
  };
  const load = async () => {
    try {
      uploads = (await api("GET", "/api/storage")).uploads;
      draw();
    } catch {
      // The rest of the page works without the total.
    }
  };
  const shown = () => `${modelLabel()} ${S.state.thinkingLevel} ${S.state.autoCompactionEnabled}`;
  let last = shown();
  page.update = () => {
    if (shown() === last) return;
    last = shown();
    draw();
  };
  draw();
  void load();
}

function openClearUploadsSheet(uploads, reload) {
  openSheet({
    title: uploads.count === 1 ? "Delete the uploaded file?" : `Delete ${uploads.count} uploaded files?`,
    subtitle: `This frees ${formatBytes(uploads.bytes)} on your computer and cannot be undone. Older chats that mention these files can no longer open them.`,
    actions: [
      { label: "Cancel", class: "btn", onClick: closeSheet },
      {
        label: "Delete",
        class: "btn btn-danger",
        onClick: async () => {
          closeSheet();
          try {
            await api("POST", "/api/clear-uploads");
          } catch (error) {
            showToast(error.message || "the files could not be deleted", "error");
          }
          void reload();
        },
      },
    ],
  });
}

function openSignOutSheet() {
  openSheet({
    title: "Sign out?",
    subtitle: "To sign in again you need the token from ~/.pi-mobile/token on your computer.",
    actions: [
      { label: "Cancel", class: "btn", onClick: closeSheet },
      {
        label: "Sign out",
        class: "btn btn-danger",
        onClick: async () => {
          try {
            await api("POST", "/api/logout");
            location.reload();
          } catch (error) {
            showToast(error.message || "could not sign out", "error");
          }
        },
      },
    ],
  });
}

function applyEnterKey() {
  const sends = prefs.get("enterSends");
  input.enterKeyHint = sends ? "send" : "enter";
  $("sendHint").textContent = sends ? "Enter" : "Ctrl Enter";
  $("lineHint").textContent = sends ? "Shift Enter" : "Enter";
}

/** Folder picker for an empty chat. Browsing never changes anything; the primary action commits. */
function openFolderSheet() {
  const state = { dir: S.workspace || "~", gen: 0, busy: false };
  const pathField = h("input", {
    class: "field",
    type: "text",
    value: state.dir,
    placeholder: "~/folder",
    spellcheck: "false",
    autocapitalize: "off",
    autocomplete: "off",
    "aria-label": "Folder path",
    "data-no-autofocus": "1",
  });
  const errorEl = h("p", { class: "field-error", hidden: true });
  const list = h("div", { class: "folder-list" }, sheetLoading("loading folders…"));
  const goBtn = h("button", { class: "btn btn-go", type: "button", text: "Open", "aria-label": "Open this path" });
  const sheet = openSheet({
    title: "Choose a folder",
    subtitle: "New chats run in this folder from now on.",
    body: [h("div", { class: "field-row" }, pathField, goBtn), errorEl, list],
    actions: [
      { label: "Cancel", class: "btn", onClick: closeSheet },
      { label: "Use this folder", class: "btn btn-primary", onClick: () => void commit() },
    ],
  });
  const primary = sheet.sheet.querySelector(".sheet-actions .btn-primary");

  function fail(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }

  function render(data) {
    list.textContent = "";
    const up = h(
      "button",
      { class: "row", type: "button", disabled: !data.parent },
      h("span", { class: "row-icon", html: ICONS.up }),
      h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Parent folder" }))
    );
    if (data.parent) up.addEventListener("click", () => void load(data.parent));
    list.append(up);

    if (data.home && data.path !== data.home) {
      const home = h(
        "button",
        { class: "row", type: "button" },
        h("span", { class: "row-icon", html: ICONS.folder }),
        h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Home" }), h("span", { class: "row-sub", text: "~" }))
      );
      home.addEventListener("click", () => void load(data.home));
      list.append(home);
    }

    const dirs = Array.isArray(data.dirs) ? data.dirs : [];
    list.append(h("div", { class: "sheet-section", text: "folders" }));
    if (!dirs.length) list.append(h("div", { class: "sheet-note", text: "No subfolders here." }));
    for (const dir of dirs) {
      const row = h(
        "button",
        { class: "row", type: "button" },
        h("span", { class: "row-icon", html: ICONS.folder }),
        h("span", { class: "row-main" }, h("span", { class: "row-title", text: dir.name })),
        h("span", { class: "row-chev", html: ICONS.chevron })
      );
      row.addEventListener("click", () => void load(dir.path));
      list.append(row);
    }
    if (data.truncated) {
      list.append(h("div", { class: "sheet-note", text: "Only the first folders are shown; type a path to reach deeper ones." }));
    }
  }

  async function load(path) {
    const gen = ++state.gen;
    errorEl.hidden = true;
    list.textContent = "";
    list.append(sheetLoading("loading folders…"));
    let data;
    try {
      data = await api("GET", `/api/dirs?path=${encodeURIComponent(path)}`);
    } catch (error) {
      if (gen !== state.gen || S.sheet !== sheet) return;
      list.textContent = "";
      list.append(h("div", { class: "sheet-note", text: "Pick a folder below, or fix the path above." }));
      fail(error.status === 404 ? "no such folder" : error.status === 400 ? "that path is not a folder" : error.message || "could not read that folder");
      return;
    }
    if (gen !== state.gen || S.sheet !== sheet) return;
    state.dir = data.path;
    pathField.value = data.path;
    render(data);
  }

  async function commit() {
    if (state.busy) return;
    state.busy = true;
    errorEl.hidden = true;
    if (primary) primary.disabled = true;
    const target = pathField.value.trim() || state.dir;
    try {
      // The server no-ops when the folder is unchanged, so a typed alias never restarts pi.
      const moved = await api("POST", "/api/workspace", { cwd: target });
      const cwd = moved?.cwd || target;
      closeSheet();
      resetConversation();
      await refreshBootstrap({ quiet: true });
      showToast(`Now working in ${shortPath(cwd)}`, "success");
    } catch (error) {
      state.busy = false;
      if (primary) primary.disabled = false;
      fail(
        error.status === 409
          ? "pi is still answering — stop it, then switch folders"
          : error.message || "could not use that folder"
      );
    }
  }

  pathField.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    pathField.blur();
    void load(pathField.value.trim() || state.dir);
  });
  goBtn.addEventListener("click", () => {
    pathField.blur();
    void load(pathField.value.trim() || state.dir);
  });

  void load(state.dir);
}

// ----------------------------------------------------------------- dialogs
function normalizeDialog(raw) {
  const source = raw && raw.request ? raw.request : raw || {};
  return {
    id: source.id,
    method: source.method || "confirm",
    title: source.title || "",
    message: source.message || "",
    options: Array.isArray(source.options) ? source.options : [],
    placeholder: source.placeholder || "",
    prefill: source.prefill || "",
  };
}

function queueDialogs() {
  if (S.activeDialog || !S.dialogs.length || S.sheet) return;
  const dialog = S.dialogs[0];
  openDialog(dialog);
}

const MULTI_SELECT_PLACEHOLDER = "1,3; custom answer";

function splitDialogTitle(title) {
  const raw = String(title || "");
  const match = raw.match(/^\[([^\]]+)\]\s*([\s\S]*)$/);
  return match ? { header: match[1].trim(), body: match[2] } : { header: "", body: raw };
}

function dialogQuestion(title) {
  const { header, body } = splitDialogTitle(title);
  // Single-select previews are appended as `--- 1. Label preview ---` blocks.
  const cut = body.search(/\n\s*---\s*\d+\./);
  return { header, question: (cut >= 0 ? body.slice(0, cut) : body).trim() };
}

function dialogPreviews(title) {
  const { body } = splitDialogTitle(title);
  const previews = [];
  const pattern = /---\s*(\d+)\.\s*(.*?)\s*preview\s*---\n([\s\S]*?)(?=\n\s*---\s*\d+\.\s*|$)/g;
  for (const match of body.matchAll(pattern)) {
    previews.push({ index: Number(match[1]), label: match[2].trim(), text: match[3].trim() });
  }
  return previews;
}

function optionParts(text) {
  const match = String(text || "").match(/^\d+\.\s+(.*?)\s+—\s+(.*)$/);
  return match ? { label: match[1].trim(), description: match[2].trim() } : { label: String(text || ""), description: "" };
}

// ask_user_question turns multiSelect into ui.input with a fixed placeholder and numbered rows.
function parseMultiSelect(dialog) {
  if (dialog.method !== "input") return null;
  const placeholder = String(dialog.placeholder || "").trim();
  const instructed = /Enter the numbers of all that apply/i.test(dialog.title || "");
  if (placeholder !== MULTI_SELECT_PLACEHOLDER && !instructed) return null;
  const { header, body } = splitDialogTitle(dialog.title);
  const question = [];
  let options = null;
  for (const line of body.split("\n")) {
    const match = line.match(/^(\d+)\.\s+(.*?)\s+—\s+(.*)$/);
    if (match && Number(match[1]) === (options ? options.length + 1 : 1)) {
      options = options || [];
      options.push({ label: match[2].trim(), description: match[3].trim() });
      continue;
    }
    if (!options) question.push(line);
  }
  if (!options || !options.length) return null;
  return { header, question: question.join("\n").trim(), options };
}

function openDialog(dialog) {
  closePalette();
  S.activeDialog = dialog.id;
  const method = dialog.method;
  const body = h("div");
  const multi = parseMultiSelect(dialog);
  const asked = multi ? { header: multi.header, question: multi.question } : dialogQuestion(dialog.title);
  let readValue = null;

  if (asked.question) body.append(h("p", { class: "dialog-question", text: asked.question }));

  if (method === "confirm") {
    body.textContent = "";
    body.append(h("p", { class: "dialog-msg", text: dialog.message || dialog.title || "Continue?" }));
  } else if (method === "select") {
    if (dialog.message) body.append(h("p", { class: "dialog-msg", text: dialog.message }));
    for (const option of dialog.options) {
      const { label, description } = optionParts(option);
      const row = h(
        "button",
        { class: "row", type: "button" },
        h(
          "span",
          { class: "row-main" },
          h("span", { class: "row-title", text: label }),
          description ? h("span", { class: "row-sub", text: description }) : null
        ),
        h("span", { class: "row-chev", html: ICONS.chevron, "aria-hidden": "true" })
      );
      row.addEventListener("click", () => respondDialog(dialog, { value: option }));
      body.append(row);
    }
    // RPC has no side-by-side pane; keep previews available behind a disclosure.
    const previews = dialogPreviews(dialog.title);
    if (previews.length) {
      const box = h("details", { class: "dialog-previews" });
      box.append(h("summary", { text: previews.length === 1 ? "1 preview" : `${previews.length} previews` }));
      for (const preview of previews) {
        box.append(
          h(
            "div",
            { class: "preview-block" },
            h("div", { class: "preview-label", text: `${preview.index}. ${preview.label}` }),
            h("div", { class: "prose", html: renderMarkdown(preview.text) })
          )
        );
      }
      body.append(box);
    }
  } else if (method === "input" && multi) {
    if (dialog.message) body.append(h("p", { class: "dialog-msg", text: dialog.message }));
    const boxes = [];
    const list = h("div", { class: "check-list" });
    multi.options.forEach((option, index) => {
      const box = h("input", { type: "checkbox", class: "check-box", value: String(index + 1) });
      boxes.push(box);
      list.append(
        h(
          "label",
          { class: "check-row" },
          h("span", { class: "check-box-wrap" }, box, h("span", { class: "check-mark", html: ICONS.check })),
          h(
            "span",
            { class: "check-main" },
            h("span", { class: "check-label", text: option.label }),
            option.description ? h("span", { class: "check-desc", text: option.description }) : null
          )
        )
      );
    });
    body.append(list);
    const custom = h("textarea", { class: "field field-short", rows: 2, placeholder: "custom answer (optional)" });
    body.append(h("label", { class: "field-label", text: "other" }), custom);
    // The extension parses "1,3; custom text"; an empty string is a deliberate empty commit.
    readValue = () => {
      const picked = boxes.filter((box) => box.checked).map((box) => box.value);
      const extra = custom.value.trim();
      const selection = picked.join(",");
      if (selection && extra) return `${selection}; ${extra}`;
      return selection || extra;
    };
  } else if (method === "input") {
    if (dialog.message) body.append(h("p", { class: "dialog-msg", text: dialog.message }));
    const field = h("textarea", {
      class: "field field-short",
      rows: 3,
      placeholder: dialog.placeholder || dialog.prefill || "",
      "data-autofocus": "true",
    });
    field.value = dialog.prefill || "";
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        respondDialog(dialog, { value: field.value });
      }
    });
    body.append(h("label", { class: "field-label", text: "response" }), field);
    readValue = () => field.value;
  } else if (method === "editor") {
    if (dialog.message) body.append(h("p", { class: "dialog-msg", text: dialog.message }));
    const field = h("textarea", { class: "field", rows: 7, "data-autofocus": "true" });
    field.value = dialog.prefill || "";
    body.append(h("label", { class: "field-label", text: "editor" }), field);
    readValue = () => field.value;
  } else {
    body.textContent = "";
    body.append(h("p", { class: "dialog-msg", text: dialog.message || `Unsupported dialog: ${method}` }));
  }

  let actions;
  if (method === "confirm") {
    actions = [
      { label: "Cancel", class: "btn", onClick: () => respondDialog(dialog, { confirmed: false }) },
      { label: "Confirm", class: "btn btn-primary", onClick: () => respondDialog(dialog, { confirmed: true }) },
    ];
  } else if (method === "select") {
    actions = [{ label: "Cancel", class: "btn", onClick: () => respondDialog(dialog, { cancelled: true }) }];
  } else if (method === "input" || method === "editor") {
    actions = [
      { label: "Cancel", class: "btn", onClick: () => respondDialog(dialog, { cancelled: true }) },
      {
        label: "Submit",
        class: "btn btn-primary",
        onClick: () => {
          const field = body.querySelector(".field");
          const value = readValue ? readValue() : field ? field.value : "";
          respondDialog(dialog, { value });
        },
      },
    ];
  } else {
    actions = [{ label: "Dismiss", class: "btn", onClick: () => respondDialog(dialog, { cancelled: true }) }];
  }

  const title =
    method === "confirm"
      ? dialog.title || "Extension request"
      : asked.header || (multi ? "Choose one or more" : method === "select" ? "Choose an option" : "Extension request");
  openSheet({
    dialog: true,
    kicker: "pi is asking",
    title,
    body,
    actions,
  });
}

async function respondDialog(dialog, payload) {
  if (!S.mock) {
    try {
      await api("POST", "/api/dialog", { id: dialog.id, ...payload });
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        // The dialog no longer exists (server restart, timeout, or another client answered it).
        // Drop the sheet: its buttons would hit the same failing endpoint forever.
        showToast(error.message || "dialog is no longer available", "warning");
        S.dialogs = S.dialogs.filter((item) => item.id !== dialog.id);
        S.activeDialog = null;
        closeSheet();
        window.setTimeout(queueDialogs, 220);
        return;
      }
      showToast(error.message || "could not answer the dialog", "error");
      return;
    }
  }
  S.dialogs = S.dialogs.filter((item) => item.id !== dialog.id);
  S.activeDialog = null;
  closeSheet();
  window.setTimeout(queueDialogs, 220);
}

// ------------------------------------------------------------------- toasts
function showToast(message, type = "info", ttl = 4000, tag = "") {
  if (!message) return;
  while (toastsEl.childElementCount >= 3) toastsEl.firstElementChild.remove();
  const label = tag || (type === "error" ? "error" : type === "success" ? "ok" : type === "warning" ? "notify" : "note");
  const toast = h(
    "div",
    { class: "toast", dataset: { type }, role: "status" },
    h("span", { class: "toast-tag", text: label }),
    h("span", { text: message })
  );
  toast.addEventListener("click", () => toast.remove());
  toastsEl.append(toast);
  window.setTimeout(() => toast.remove(), ttl);
}

// ------------------------------------------------------------------ banner
function showBanner(text) {
  bannerText.textContent = text;
  banner.hidden = false;
}

function hideBanner() {
  banner.hidden = true;
}

// ------------------------------------------------------------- global keys
function onGlobalKey(event) {
  if (event.key !== "Escape") return;
  if (!viewer.hidden) {
    closeViewer();
    return;
  }
  if (S.palette.open) {
    closePalette();
    return;
  }
  if (S.sheet) {
    if (S.sheet.dialog) {
      const dialog = S.dialogs.find((item) => item.id === S.activeDialog);
      if (dialog) respondDialog(dialog, dialog.method === "confirm" ? { confirmed: false } : { cancelled: true });
    } else {
      closeSheet();
      event.preventDefault(); // or the browser's own back handling also closes the page underneath
    }
    return;
  }
  if (S.pages.length) {
    event.preventDefault();
    closePage(S.pages.at(-1));
  }
}

// -------------------------------------------------------------------- login
function showLogin() {
  if (S.loginShown) return;
  S.loginShown = true;
  const field = h("input", {
    class: "field",
    type: "password",
    placeholder: "Token",
    "aria-label": "Token",
    autocomplete: "current-password",
    "data-autofocus": "true",
  });
  const errorEl = h("p", { class: "field-error", role: "alert", hidden: true });
  const submit = async () => {
    const token = field.value.trim();
    if (!token) return;
    errorEl.hidden = true;
    try {
      await api("POST", "/api/login", { token });
      S.loginShown = false;
      closeSheet();
      start();
    } catch (error) {
      errorEl.textContent = error.status === 401 ? "That token isn’t right. Check that you copied all of it." : error.message || "sign in failed";
      errorEl.hidden = false;
      field.focus();
    }
  };
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submit();
    }
  });
  openSheet({
    dialog: true,
    logo: true,
    title: "Sign in to pi",
    subtitle: "Paste the token stored in ~/.pi-mobile/token on your computer.",
    body: [field, errorEl],
    actions: [{ label: "Sign in", class: "btn btn-primary", onClick: submit }],
  });
}

// ------------------------------------------------------------- service work
function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  const register = () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

// --------------------------------------------------------------------- mock
/** The demo answers for the server, so every page can be tried without a computer behind it. */
async function mockApi(method, path, body = {}) {
  await new Promise((resolve) => setTimeout(resolve, 140));
  const demo = S.demo;
  const open = (chat) => {
    demo.boot = {
      state: { ...S.state, sessionFile: chat.path, sessionName: chat.name, isStreaming: false },
      stats: { ...S.stats, contextUsage: { tokens: chat.messages?.length ? 14200 : 0, contextWindow: 200000 }, cost: chat.messages?.length ? 0.08 : 0 },
      messages: chat.messages || [],
      queue: { steering: [], followUp: [] },
      workspace: chat.cwd,
    };
  };
  switch (path.split("?")[0]) {
    case "/api/bootstrap":
      return demo.boot;
    case "/api/sessions":
      return { folders: [{ cwd: "", sessions: demo.chats }] };
    case "/api/open-session":
      open(demo.chats.find((chat) => chat.path === body.path));
      return { ok: true };
    case "/api/new-session":
      open({ path: `/demo/${Date.now()}`, name: "", cwd: S.workspace });
      return { ok: true };
    case "/api/workspace":
      open({ path: `/demo/${Date.now()}`, name: "", cwd: body.cwd.replace(/^~/, "/home/you") });
      return { ok: true, cwd: demo.boot.workspace };
    case "/api/rename-session":
      demo.chats.find((chat) => chat.path === body.path).name = body.name;
      return { ok: true };
    case "/api/delete-session": {
      const wasOpen = body.path === S.state.sessionFile;
      demo.chats = demo.chats.filter((chat) => chat.path !== body.path);
      if (wasOpen) open({ path: `/demo/${Date.now()}`, name: "", cwd: S.workspace });
      return { ok: true, wasOpen };
    }
    case "/api/dirs": {
      const dir = decodeURIComponent(path.split("path=")[1] || "~").replace(/^~/, "/home/you");
      const names = dir === "/home/you" ? ["pi-mobile", "website", "thesis", "scripts"] : ["src", "test"];
      return { path: dir, home: "/home/you", parent: dir === "/home/you" ? null : dir.replace(/\/[^/]+$/, ""), dirs: names.map((name) => ({ name, path: `${dir}/${name}` })) };
    }
    case "/api/model":
      return { model: S.models.find((model) => model.id === body.modelId) };
    case "/api/thinking":
      return { level: body.level };
    case "/api/storage":
      return { uploads: demo.uploads };
    case "/api/clear-uploads":
      demo.uploads = { count: 0, bytes: 0 };
      return { ok: true };
    case "/api/auto-compaction":
      return { ok: true };
    default:
      throw new ApiError(0, "This is a demo, so nothing is sent.");
  }
}

function mockChats(now) {
  const hour = 3_600_000;
  const chat = (id, hours, cwd, name, asked, answer) => ({
    path: `/demo/${id}`,
    name,
    cwd: `/home/you${cwd}`,
    mtime: now - hours * hour,
    size: 48_000,
    preview: answer,
    messages: [
      { role: "user", content: asked, timestamp: now - hours * hour - 60_000 },
      { role: "assistant", model: "claude-sonnet-4", content: [{ type: "text", text: answer }], stopReason: "stop", timestamp: now - hours * hour },
    ],
  });
  return [
    { path: S.state.sessionFile, name: S.state.sessionName, cwd: S.workspace, mtime: now, size: 91_000, preview: "The race is fixed. Running the suite three times to confirm.", messages: S.messages },
    chat("nav", 3, "/website", "Make the menu work on phones", "The menu is cut off on my phone. Can you fix it?", "Fixed. The menu now opens full width below 600px and closes when you tap outside it."),
    chat("backup", 27, "", "Back up my photos every Sunday", "Set up a weekly backup of ~/Pictures to the external drive.", "Done. A timer runs every Sunday at 10:00 and skips quietly if the drive isn't plugged in."),
    chat("thesis", 30, "/thesis", "Check the references in chapter 3", "Do all citations in chapter 3 have an entry in the bibliography?", "Two are missing: Rossi 2019 and Chen 2021. The other 34 are fine."),
    chat("rename", 96, "/scripts", "Rename 400 scans by date", "Rename my scans so they start with the date.", "All 412 files renamed. I kept a list of the old names in renamed.csv."),
    chat("speed", 24 * 12, "/website", "Why is the home page slow?", "The home page takes 6 seconds to load. Why?", "One 9 MB photo at the top is most of it. As a 1600px WebP it is 180 KB."),
    chat("budget", 24 * 47, "", "Turn my bank export into a chart", "Can you chart my spending per month from this CSV?", "Here it is: spending.png. December is highest, mostly travel."),
  ];
}

function mockPhoto(from, to, sun = true) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 800;
  const context = canvas.getContext("2d");
  const gradient = context.createLinearGradient(0, 0, 1200, 800);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 1200, 800);
  if (sun) {
    context.fillStyle = "rgba(255, 231, 184, .5)";
    context.beginPath();
    context.arc(860, 240, 118, 0, Math.PI * 2);
    context.fill();
  }
  context.fillStyle = "rgba(9, 11, 14, .62)";
  context.beginPath();
  context.moveTo(0, 800);
  context.lineTo(0, 560);
  context.lineTo(250, 330);
  context.lineTo(520, 610);
  context.lineTo(780, 410);
  context.lineTo(1200, 760);
  context.lineTo(1200, 800);
  context.closePath();
  context.fill();
  context.strokeStyle = "rgba(255, 255, 255, .08)";
  context.lineWidth = 1;
  for (let y = 80; y < 800; y += 80) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(1200, y);
    context.stroke();
  }
  return canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
}

function mockDialog(method) {
  const base = { id: `mock-dialog-${method}`, method };
  if (method === "confirm") {
    return { ...base, title: "Run the full suite?", message: "This executes 84 tests across three packages." };
  }
  if (method === "input") {
    return { ...base, title: "Name this session", message: "The name appears in the session switcher.", placeholder: "watcher flake" };
  }
  if (method === "editor") {
    return { ...base, title: "Edit the instructions", message: "These are sent as the next prompt.", prefill: "Prefer minimal diffs.\nKeep the watcher tests under 100ms." };
  }
  if (method === "multi") {
    return {
      ...base,
      method: "input",
      placeholder: "1,3; custom answer",
      title:
        "[Toppings] Which toppings?\n\n1. Cheese — dairy\n2. Olives — salty\n3. Basil — herb\n\n" +
        'Enter the numbers of all that apply, comma-separated (e.g. "1,3"). Add "; custom answer" to include your own text, or type only custom text.',
    };
  }
  return {
    ...base,
    method: "select",
    title: "Which suite should the fix cover?",
    message: "The rerun loop can target the watcher test only, or the whole suite.",
    options: ["watcher.test.ts", "all tests", "ask me later"],
  };
}

function initMock() {
  const now = Date.now();
  const photoA = mockPhoto("#3b2f4a", "#c98a3f");
  const photoB = mockPhoto("#1b2d3a", "#5f8fa8", false);

  S.state = {
    model: { provider: "anthropic", id: "claude-sonnet-4", name: "Sonnet 4", contextWindow: 200000 },
    thinkingLevel: "medium",
    isStreaming: true,
    sessionName: "Find the flaky watcher test",
    sessionFile: "/demo/watcher",
    sessionId: "mock-session",
    messageCount: 9,
  };
  S.stats = {
    tokens: { input: 41200, output: 8300, cacheRead: 21000, cacheWrite: 0, totalTokens: 49500 },
    cost: 0.42,
    contextUsage: { tokens: 60000, contextWindow: 200000, percent: 30 },
  };
  S.workspace = "/home/you/pi-mobile";
  S.thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh"];
  S.version = "demo";
  S.models = [
    { provider: "anthropic", id: "claude-sonnet-4", name: "Sonnet 4", contextWindow: 200000 },
    { provider: "anthropic", id: "claude-opus-4", name: "Opus 4", contextWindow: 200000 },
    { provider: "openai", id: "gpt-5-codex", name: "GPT-5 Codex", contextWindow: 272000 },
    { provider: "deepseek", id: "deepseek-chat", name: "DeepSeek Chat", contextWindow: 64000 },
  ];
  S.commands = [
    { name: "skill:pptx", description: "Build an editable deck from notes", source: "skill" },
    { name: "skill:dataviz", description: "Recommend a chart for a dataset", source: "skill" },
    { name: "fix-tests", description: "Reproduce failing tests, then patch the code", source: "prompt" },
    { name: "review", description: "Review the current diff for bugs", source: "prompt" },
    { name: "deploy", description: "Ship the current branch to staging", source: "extension" },
    { name: "trace", description: "Attach the session trace to the next message", source: "extension" },
  ];
  S.queue = { steering: [], followUp: ["also check whether the retry path leaves the temp dir behind"] };
  S.extStatus.set("build", "3 runs queued");
  S.streaming = true;

  S.tools.set("call_bash_1", {
    status: "done",
    output: "$ bun test test/watcher.test.ts --rerun 5\n\n✓ watcher › ignores temp dirs (12ms)\n✓ watcher › debounces rapid writes (31ms)\n✗ watcher › survives cleanup race (run 4)\n  error: EBUSY: resource busy or locked, unlink 'tmp/watcher-144'\n\n4 passed, 1 failed",
    images: [],
    durationMs: 1240,
  });
  S.tools.set("call_grep_2", {
    status: "error",
    output: "No matches found for /setTimeout\\(.*3000/ in src/ or test/.\n\nChecked 84 files in 96ms.",
    images: [],
    durationMs: 96,
  });
  S.tools.set("call_bash_3", {
    status: "running",
    output: "run 1 …\n✓ watcher › ignores temp dirs (11ms)\n✓ watcher › debounces rapid writes (29ms)\n✓ watcher › survives cleanup race (44ms)\n\nrun 2 …\n✓ watcher › ignores temp dirs (10ms)\n✓ watcher › debounces rapid writes (28ms)",
    images: [],
    durationMs: null,
  });

  S.messages = [
    {
      role: "user",
      content: [
        {
          type: "text",
          text: "CI keeps flaking on the watcher tests. Can you find the race? Two screenshots from the failing run are attached.",
        },
        { type: "image", data: photoA, mimeType: "image/jpeg" },
        { type: "image", data: photoB, mimeType: "image/jpeg" },
      ],
      timestamp: now - 420000,
    },
    {
      role: "assistant",
      model: "claude-sonnet-4",
      content: [
        {
          type: "thinking",
          thinking:
            "The failure only happens on run 4 of 5, and the error is EBUSY on unlink. That smells like the temp directory is removed while a recursive watcher still holds a handle. I should look at the cleanup path first, then reproduce with --rerun 5 before changing anything.",
        },
        {
          type: "text",
          text: "The failure is a race between the watcher and **cleanup**, not a slow assertion. `resetDir()` unlinks `tmp/watcher-*` while the recursive watcher still holds a handle, so the next `writeFile` recreates the path and the following `unlink` returns `EBUSY`.",
        },
        {
          type: "toolCall",
          id: "call_bash_1",
          name: "bash",
          arguments: { command: "bun test test/watcher.test.ts --rerun 5" },
        },
      ],
      usage: { reasoning: 412, output: 168, totalTokens: 580, cost: { total: 0.012 } },
      stopReason: "toolUse",
      timestamp: now - 400000,
    },
    { role: "toolResult", toolCallId: "call_bash_1", toolName: "bash", content: [{ type: "text", text: "$ bun test test/watcher.test.ts --rerun 5\n\n✓ watcher › ignores temp dirs (12ms)\n✓ watcher › debounces rapid writes (31ms)\n✗ watcher › survives cleanup race (run 4)\n  error: EBUSY: resource busy or locked, unlink 'tmp/watcher-144'\n\n4 passed, 1 failed" }], isError: false, timestamp: now - 398700 },
    {
      role: "assistant",
      model: "claude-sonnet-4",
      content: [
        {
          type: "text",
          text: "It reproduces on the fourth run. I checked whether a debounce fix was already attempted:",
        },
        {
          type: "toolCall",
          id: "call_grep_2",
          name: "grep",
          arguments: { pattern: "setTimeout\\(.*3000" },
        },
      ],
      usage: { reasoning: 88, output: 42, totalTokens: 130 },
      stopReason: "toolUse",
      timestamp: now - 390000,
    },
    { role: "toolResult", toolCallId: "call_grep_2", toolName: "grep", content: [{ type: "text", text: "No matches found for /setTimeout\\(.*3000/ in src/ or test/.\n\nChecked 84 files in 96ms." }], isError: true, timestamp: now - 389900 },
    {
      role: "assistant",
      model: "claude-sonnet-4",
      content: [
        { type: "thinking", thinking: "Before patching, check how cleanup is sequenced in the watcher." },
        { type: "toolCall", id: "call_read_5", name: "read", arguments: { path: "src/watch.ts" } },
        { type: "toolCall", id: "call_bash_6", name: "bash", arguments: { command: "rg -n 'close\\(' src/watch.ts" } },
      ],
      usage: { reasoning: 210, totalTokens: 260 },
      stopReason: "toolUse",
      timestamp: now - 340000,
    },
    { role: "toolResult", toolCallId: "call_read_5", toolName: "read", content: [{ type: "text", text: "1  export function watchTree(dir: string, opts: Options) {\n2    const watcher = chokidar.watch(dir, { ignoreInitial: true });\n3    return { close: () => watcher.close(), on: watcher.on.bind(watcher) };" }], isError: false, durationMs: 18, timestamp: now - 339980 },
    { role: "toolResult", toolCallId: "call_bash_6", toolName: "bash", content: [{ type: "text", text: "3:    return { close: () => watcher.close(), on: watcher.on.bind(watcher) };" }], isError: false, durationMs: 42, timestamp: now - 339940 },
    {
      role: "assistant",
      model: "claude-sonnet-4",
      content: [
        { type: "thinking", thinking: "The close handler exists, so the failure is ordering in afterEach. I can delegate the review." },
        { type: "toolCall", id: "call_subagent_7", name: "subagent", arguments: { agent: "reviewer", task: "Review the watcher cleanup ordering and list risks.", async: false } },
      ],
      usage: { reasoning: 120, totalTokens: 190 },
      stopReason: "toolUse",
      timestamp: now - 300000,
    },
    {
      role: "toolResult",
      toolCallId: "call_subagent_7",
      toolName: "subagent",
      content: [{ type: "text", text: "Run fan-out: 1/64 used, 63 remaining\nNo blockers: close() runs first and rm() is awaited." }],
      details: {
        mode: "single",
        results: [
          {
            index: 0,
            agent: "reviewer",
            task: "Review the watcher cleanup ordering and list risks.",
            model: "claude-sonnet-4:high",
            exitCode: 0,
            finalOutput: "No blockers: close() runs first and rm() is awaited.\nResidual risk: a write that lands between close() and rm().",
            usage: { input: 820, output: 240, total: 1060 },
            progressSummary: { toolCount: 2, tokens: 1840, durationMs: 12400 },
          },
        ],
      },
      isError: false,
      durationMs: 12400,
      timestamp: now - 287000,
    },
    {
      role: "user",
      content: "Try the flaky test in isolation, then compare the three runs.",
      timestamp: now - 240000,
    },
    {
      role: "assistant",
      model: "claude-sonnet-4",
      content: [
        {
          type: "text",
          text:
            "## Isolated run\n\n" +
            "I moved the cleanup behind the watcher's `close()` promise. Keeping the diff small makes the race easy to reason about:\n\n" +
            "```ts\n" +
            "// test/watcher.test.ts\n" +
            "import { afterEach, describe, expect, test } from \"bun:test\";\n" +
            "import { mkdtemp, rm, writeFile } from \"node:fs/promises\";\n" +
            "import { tmpdir } from \"node:os\";\n" +
            "import { join } from \"node:path\";\n" +
            "import { watchTree } from \"../src/watch\";\n" +
            "\n" +
            "describe(\"watcher\", () => {\n" +
            "  let dir: string;\n" +
            "  let watcher: Awaited<ReturnType<typeof watchTree>>;\n" +
            "\n" +
            "  afterEach(async () => {\n" +
            "    // close first: the watcher holds an inotify handle to the dir\n" +
            "    await watcher?.close();\n" +
            "    await rm(dir, { recursive: true, force: true });\n" +
            "  });\n" +
            "\n" +
            "  test(\"survives cleanup race\", async () => {\n" +
            "    dir = await mkdtemp(join(tmpdir(), \"watcher-\"));\n" +
            "    watcher = await watchTree(dir, { debounceMs: 12 });\n" +
            "\n" +
            "    const seen: string[] = [];\n" +
            "    watcher.on(\"change\", (path) => seen.push(path));\n" +
            "\n" +
            "    for (let i = 0; i < 3; i++) {\n" +
            "      await writeFile(join(dir, `file-${i}.txt`), String(i));\n" +
            "    }\n" +
            "    await watcher.idle();\n" +
            "\n" +
            "    expect(seen).toEqual([\n" +
            "      \"file-0.txt\",\n" +
            "      \"file-1.txt\",\n" +
            "      \"file-2.txt\",\n" +
            "    ]);\n" +
            "  });\n" +
            "});\n" +
            "```\n\n" +
            "The three isolated runs agree:\n\n" +
            "| run | duration | result | note |\n" +
            "| --- | --- | --- | --- |\n" +
            "| 1 | 118ms | pass | cold cache |\n" +
            "| 2 | 96ms | pass | — |\n" +
            "| 3 | 544ms | **fail** | EBUSY on unlink |\n\n" +
            "> The third run is the interesting one: it fails only after the suite has touched `tmp/watcher-*` at least twice.\n\n" +
            "Next steps:\n\n" +
            "- close the watcher before `rm()` in `afterEach`\n" +
            "- add a regression test that runs the cleanup path twice\n" +
            "- keep the rerun loop in CI, but cap it at 3 attempts\n\n" +
            "Details in [the CI log](https://ci.example.dev/pi-mobile/runs/1442).",
        },
        { type: "toolCall", id: "call_read_4", name: "read", arguments: { path: "src/watch.ts" } },
      ],
      usage: { reasoning: 640, output: 420, totalTokens: 1060 },
      stopReason: "toolUse",
      timestamp: now - 60000,
    },
  ];

  S.fleet.set("async:9f2c4a1b-demo", {
    key: "async:9f2c4a1b-demo",
    source: "async",
    runId: "9f2c4a1b-demo",
    agent: "scout",
    task: "Scan the repository for timer leaks and report the three riskiest call sites.",
    model: "deepseek/deepseek-flash",
    thinking: "low",
    state: "running",
    toolCount: 3,
    turnCount: 2,
    tokens: 1240,
    startedAt: now - 42000,
    lastActivityAt: now - 3000,
    recentTools: [
      { tool: "grep", args: "setTimeout(" },
      { tool: "read", args: "src/watch.ts" },
      { tool: "bash", args: "rg -n 'clearTimeout' src/" },
    ],
    recentOutput: ["src/watch.ts:41  setTimeout(flush, debounce)"],
  });
  S.fleet.set("async:4b1e77c2-demo", {
    key: "async:4b1e77c2-demo",
    source: "async",
    runId: "4b1e77c2-demo",
    agent: "researcher",
    task: "Compare the two retry strategies and recommend one.",
    model: "deepseek/deepseek-chat",
    state: "done",
    toolCount: 5,
    tokens: 3120,
    startedAt: now - 180000,
    endedAt: now - 120000,
    durationMs: 60000,
    finalOutput: "Recommendation: cap retries at 3 and reuse the existing backoff helper.",
  });
  S.messages.push({
    role: "custom",
    customType: "subagent-notify",
    content:
      "Background task completed: **researcher**\n\nresearcher:\nCompared both retry strategies.\n\nOutput: cap retries at 3\n\nChanged files: none\n",
    details: { runs: [{ agent: "researcher", status: "completed", runId: "4b1e77c2-demo", durationMs: 60000 }] },
    timestamp: now - 119000,
  });

  S.live = {
    role: "assistant",
    model: "claude-sonnet-4",
    content: [
      {
        type: "text",
        text: "Running the suite three times to confirm the fix holds under repetition.",
      },
      {
        type: "toolCall",
        id: "call_bash_3",
        name: "bash",
        arguments: { command: "for i in 1 2 3; do bun test test/watcher.test.ts; done" },
        _streaming: true,
      },
    ],
    usage: { thinking: 120, totalTokens: 180 },
    timestamp: now,
  };

  const dialogParam = params.get("dialog");
  if (dialogParam !== "0") {
    const method = ["select", "confirm", "input", "editor", "multi"].includes(dialogParam) ? dialogParam : "select";
    S.dialogs = [mockDialog(method)];
  }

  S.demo = { chats: mockChats(now), uploads: { count: 12, bytes: 41_300_000 }, boot: null };
  // The sample chat is short; this stands in for a longer one so the breakdown has something to show.
  const words = (tokens) => "word".repeat(tokens);
  S.demo.context = (path) =>
    path === "/demo/watcher" && [
      { role: "user", content: words(5200) },
      { role: "assistant", content: [{ type: "thinking", thinking: words(9400) }, { type: "text", text: words(7100) }] },
      { role: "toolResult", content: words(26500) },
    ];
  renderAll();
  queueDialogs();
}

// --------------------------------------------------------------------- go
start();
