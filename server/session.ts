import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { EventHub, LogRing, PiConnection, RpcError } from "./rpc";
import { defaultSessionDir, realSessionName } from "./sessions";

export interface SupervisorConfig {
  bin: string;
  extraArgs: string[];
  workspace: string;
  sessionDir: string;
  sessionDirOverride: boolean;
  /** Directory whose subdirectories hold the phone's per-workspace session dirs. */
  sessionsRoot: string;
  name: string;
  approve: boolean;
}

export interface BootstrapPayload {
  state: Record<string, unknown>;
  stats: Record<string, unknown>;
  messages: unknown[];
  commands: unknown[];
  models: unknown[];
  thinkingLevels: string[];
  queue: { steering: unknown[]; followUp: unknown[] };
  dialogs: unknown[];
  workspace: string;
  lastSeq: number;
}

// Tells the agent it is being used from a phone and how to hand files over.
const PI_EXTENSION = join(import.meta.dir, "pi-extension.ts");

const DEFAULT_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high"];
const BOOTSTRAP_TIMEOUT = 8000;
const CONNECT_TIMEOUT = 15000;
// Bootstrap must not stall the first phone render while pi is crashed or missing.
const BOOTSTRAP_CONNECT_TIMEOUT = 2000;

function emptyState(): Record<string, unknown> {
  return {
    model: null,
    thinkingLevel: null,
    isStreaming: false,
    isCompacting: false,
    sessionFile: null,
    sessionId: null,
    sessionName: null,
    messageCount: 0,
    pendingMessageCount: 0,
  };
}

function emptyStats(): Record<string, unknown> {
  return {
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    cost: 0,
    contextUsage: null,
  };
}

/** Commands the phone can run: skills, prompt templates and extension commands. */
export function filterCommands(commands: unknown[]): unknown[] {
  return commands.filter((command) => {
    const source = (command as { source?: unknown })?.source;
    return source === "extension" || source === "prompt" || source === "skill";
  });
}

export class PiSupervisor {
  readonly hub = new EventHub();
  readonly logs = new LogRing();
  private config: SupervisorConfig;
  private conn: PiConnection | null = null;
  private stopping = false;
  private backoff = 1000;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private stabilityTimer: ReturnType<typeof setTimeout> | null = null;
  private spawnCount = 0;
  private connectionWaiters: Array<(conn: PiConnection | null) => void> = [];
  private cached = {
    state: null as Record<string, unknown> | null,
    stats: null as Record<string, unknown> | null,
    messages: [] as unknown[],
    commands: [] as unknown[],
    models: [] as unknown[],
    thinkingLevels: DEFAULT_THINKING_LEVELS.slice(),
    queue: { steering: [] as unknown[], followUp: [] as unknown[] },
  };
  private streaming = false;

  constructor(config: SupervisorConfig) {
    this.config = config;
  }

  get workspace(): string {
    return this.config.workspace;
  }

  get sessionDir(): string {
    return this.config.sessionDir;
  }

  get sessionsRoot(): string {
    return this.config.sessionsRoot;
  }

  get sessionDirOverride(): boolean {
    return this.config.sessionDirOverride;
  }

  get isStreaming(): boolean {
    return this.streaming || Boolean((this.cached.state as any)?.isStreaming);
  }

  get piRunning(): boolean {
    return this.conn?.alive ?? false;
  }

  start(): void {
    this.spawn();
  }

  private childArgs(): string[] {
    const builtIn = [
      "--mode",
      "rpc",
      "--session-dir",
      this.config.sessionDir,
      "--extension",
      PI_EXTENSION,
    ];
    if (this.config.name) builtIn.push("--name", this.config.name);
    if (this.config.approve) builtIn.push("--approve");
    const extra = this.config.extraArgs;
    // Bun/Node put the entry script before script flags; tests pass `bun <script>` here.
    if (extra.length > 0 && /\.[cm]?[jt]s$/.test(extra[0])) {
      return [extra[0], ...builtIn, ...extra.slice(1)];
    }
    return [...builtIn, ...extra];
  }

  private spawn(): void {
    this.restartTimer = null;
    if (this.stopping) return;
    let conn: PiConnection;
    try {
      conn = new PiConnection({
        bin: this.config.bin,
        args: this.childArgs(),
        cwd: this.config.workspace,
        hub: this.hub,
        logs: this.logs,
        onEvent: (record) => this.trackEvent(record),
        onExit: (code, signal) => {
          if (this.conn !== conn) return; // deliberate replacement, not a crash
          this.conn = null;
          this.streaming = false;
          if (this.cached.state) this.cached.state.isStreaming = false;
          if (this.stabilityTimer) {
            clearTimeout(this.stabilityTimer);
            this.stabilityTimer = null;
          }
          this.hub.publish("status", {
            piRunning: false,
            workspace: this.config.workspace,
            streaming: false,
          });
          if (this.stopping) return;
          const delay = Math.min(this.backoff, 30_000);
          this.backoff = Math.min(this.backoff * 2, 30_000);
          this.hub.publish("spawn", {
            ok: false,
            error: `pi exited (code ${code ?? "null"}${signal ? `, ${signal}` : ""})`,
            retryInMs: delay,
          });
          this.restartTimer = setTimeout(() => this.spawn(), delay);
        },
      });
      this.conn = conn;
      conn.start();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.conn = null;
      this.hub.publish("spawn", { ok: false, error: message });
      const delay = Math.min(this.backoff, 30_000);
      this.backoff = Math.min(this.backoff * 2, 30_000);
      this.restartTimer = setTimeout(() => this.spawn(), delay);
      return;
    }

    const isRestart = this.spawnCount++ > 0;
    this.stabilityTimer = setTimeout(() => {
      this.backoff = 1000;
    }, 30_000);
    this.hub.publish("spawn", { ok: true });
    this.hub.publish("status", {
      piRunning: true,
      workspace: this.config.workspace,
      streaming: this.streaming,
    });
    const waiters = this.connectionWaiters;
    this.connectionWaiters = [];
    for (const resolve of waiters) resolve(conn);
    if (isRestart) void this.resync(conn);
  }

  /** After a restart, re-bootstrap state and tell clients to refetch. */
  private async resync(conn: PiConnection): Promise<void> {
    try {
      await this.refreshCache(conn, 15_000);
    } catch {
      // best effort
    }
    if (this.conn === conn) this.hub.publish("resync", {});
  }

  private async refreshCache(conn: PiConnection, timeoutMs: number): Promise<void> {
    const [state, messages, commands, models, stats, thinking] = await Promise.all([
      conn.request<Record<string, unknown>>("get_state", {}, timeoutMs).catch(() => null),
      conn.request<{ messages?: unknown[] }>("get_messages", {}, timeoutMs).catch(() => null),
      conn.request<{ commands?: unknown[] }>("get_commands", {}, timeoutMs).catch(() => null),
      conn.request<{ models?: unknown[] }>("get_available_models", {}, timeoutMs).catch(() => null),
      conn.request<Record<string, unknown>>("get_session_stats", {}, timeoutMs).catch(() => null),
      conn
        .request<{ levels?: string[] }>("get_available_thinking_levels", {}, timeoutMs)
        .catch(() => null),
    ]);
    if (state) this.cached.state = state;
    if (messages?.messages) this.cached.messages = messages.messages;
    if (commands?.commands) this.cached.commands = filterCommands(commands.commands);
    if (models?.models) this.cached.models = models.models;
    if (stats) this.cached.stats = stats;
    if (thinking?.levels?.length) this.cached.thinkingLevels = thinking.levels;
  }

  private trackEvent(record: Record<string, unknown>): void {
    switch (record.type) {
      case "agent_start":
        this.streaming = true;
        if (this.cached.state) this.cached.state.isStreaming = true;
        break;
      case "agent_settled":
        this.streaming = false;
        if (this.cached.state) this.cached.state.isStreaming = false;
        break;
      case "queue_update": {
        const steering = Array.isArray(record.steering) ? record.steering : [];
        const followUp = Array.isArray(record.followUp) ? record.followUp : [];
        this.cached.queue = { steering, followUp };
        break;
      }
      case "thinking_level_changed":
        if (this.cached.state && typeof record.level === "string") {
          this.cached.state.thinkingLevel = record.level;
        }
        break;
      case "session_info_changed":
        if (this.cached.state) {
          this.cached.state.sessionName = typeof record.name === "string" ? record.name : null;
        }
        break;
    }
  }

  /** Resolve with the live child, waiting out a restart gap without unbounded blocking. */
  waitForConnection(timeoutMs = CONNECT_TIMEOUT): Promise<PiConnection | null> {
    if (this.conn) return Promise.resolve(this.conn);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.connectionWaiters = this.connectionWaiters.filter((entry) => entry !== waiter);
        resolve(null);
      }, timeoutMs);
      const waiter = (conn: PiConnection | null) => {
        clearTimeout(timer);
        resolve(conn);
      };
      this.connectionWaiters.push(waiter);
    });
  }

  async bootstrap(): Promise<BootstrapPayload> {
    // Snapshot before the RPC reads: an event published during them is neither in `messages`
    // nor replayed if we reported a later seq, so the client would silently drop it.
    const lastSeq = this.hub.lastSeq;
    const conn = await this.waitForConnection(BOOTSTRAP_CONNECT_TIMEOUT);
    if (conn) {
      const live = await Promise.allSettled([
        conn.request<Record<string, unknown>>("get_state", {}, BOOTSTRAP_TIMEOUT),
        conn.request<Record<string, unknown>>("get_session_stats", {}, BOOTSTRAP_TIMEOUT),
        conn.request<{ messages?: unknown[] }>("get_messages", {}, BOOTSTRAP_TIMEOUT),
        conn.request<{ commands?: unknown[] }>("get_commands", {}, BOOTSTRAP_TIMEOUT),
        conn.request<{ models?: unknown[] }>("get_available_models", {}, BOOTSTRAP_TIMEOUT),
        conn.request<{ levels?: string[] }>("get_available_thinking_levels", {}, BOOTSTRAP_TIMEOUT),
      ]);
      const [state, stats, messages, commands, models, thinking] = live;
      if (state.status === "fulfilled") this.cached.state = state.value;
      if (stats.status === "fulfilled") this.cached.stats = stats.value;
      if (messages.status === "fulfilled" && messages.value?.messages) {
        this.cached.messages = messages.value.messages;
      }
      if (commands.status === "fulfilled" && commands.value?.commands) {
        this.cached.commands = filterCommands(commands.value.commands);
      }
      if (models.status === "fulfilled" && models.value?.models) {
        this.cached.models = models.value.models;
      }
      if (thinking.status === "fulfilled" && thinking.value?.levels?.length) {
        this.cached.thinkingLevels = thinking.value.levels;
      }
    }

    const state = { ...emptyState(), ...(this.cached.state ?? {}) };
    state.isStreaming = Boolean(state.isStreaming) || this.streaming;
    state.sessionName = realSessionName(state.sessionName) || null;
    return {
      state,
      stats: { ...emptyStats(), ...(this.cached.stats ?? {}) },
      messages: this.cached.messages,
      commands: this.cached.commands,
      models: this.cached.models,
      thinkingLevels: this.cached.thinkingLevels,
      queue: this.cached.queue,
      dialogs: this.conn ? [...this.conn.dialogs.values()] : [],
      workspace: this.config.workspace,
      lastSeq,
    };
  }

  async request<T = unknown>(type: string, payload: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    const conn = await this.waitForConnection();
    if (!conn) throw new RpcError(type, "pi is not running");
    return conn.request<T>(type, payload, timeoutMs);
  }

  async prompt(
    message: string,
    images: Array<Record<string, unknown>> | undefined,
    behavior: "steer" | "followUp" | undefined,
  ): Promise<{ disposition?: string }> {
    const payload: Record<string, unknown> = { message };
    if (images && images.length > 0) payload.images = images;
    if (behavior) payload.streamingBehavior = behavior;
    return this.request<{ disposition?: string }>("prompt", payload);
  }

  isExtensionCommand(message: string): boolean {
    if (!message.startsWith("/")) return false;
    const name = message.slice(1).split(/\s+/, 1)[0];
    const known = this.cached.commands.find(
      (command) => (command as { name?: unknown }).name === name,
    ) as { source?: unknown } | undefined;
    if (known) return known.source === "extension";
    // A degraded bootstrap leaves the command cache empty. Let pi decide (and answer with its
    // own error) instead of forcing a streamingBehavior that pi rejects for slash commands.
    return this.cached.commands.length === 0;
  }

  async respondDialog(
    id: string,
    response: { value?: unknown; confirmed?: boolean; cancelled?: boolean },
  ): Promise<boolean> {
    const conn = this.conn;
    if (!conn) return false;
    return conn.respondDialog(id, response);
  }

  async setWorkspace(cwd: string): Promise<void> {
    this.config = {
      ...this.config,
      workspace: cwd,
      sessionDir: this.config.sessionDirOverride
        ? this.config.sessionDir
        : defaultSessionDir(process.env.PI_MOBILE_HOME || process.env.HOME || ".", cwd),
    };
    await this.replaceChild();
  }

  /** Drop everything cached from the old child, so a restart never resurrects its transcript. */
  private resetCache(): void {
    this.cached = {
      state: null,
      stats: null,
      messages: [],
      commands: [],
      models: [],
      thinkingLevels: DEFAULT_THINKING_LEVELS.slice(),
      queue: { steering: [], followUp: [] },
    };
  }

  private async replaceChild(): Promise<void> {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.resetCache();
    const old = this.conn;
    this.conn = null;
    this.backoff = 1000;
    if (old) {
      old.kill("SIGTERM");
      await old.waitForExit(3000);
    }
    this.spawn();
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.stabilityTimer) {
      clearTimeout(this.stabilityTimer);
      this.stabilityTimer = null;
    }
    const conn = this.conn;
    this.conn = null;
    if (conn) await conn.shutdown();
  }

  /** Read-only access for /healthz and tests without a full bootstrap round trip. */
  get cachedState(): Record<string, unknown> | null {
    return this.cached.state;
  }
}

export function resolveSupervisorConfig(env: NodeJS.ProcessEnv = process.env): SupervisorConfig {
  const home = env.PI_MOBILE_HOME || env.HOME || ".";
  const workspace = env.PI_MOBILE_CWD || home;
  const override = env.PI_MOBILE_SESSION_DIR?.trim();
  const sessionDir = override || defaultSessionDir(home, workspace);
  return {
    bin: env.PI_BIN || "pi",
    extraArgs: resolveExtraArgs(env.PI_BIN_ARGS || ""),
    workspace,
    sessionDir,
    sessionDirOverride: Boolean(override),
    sessionsRoot: override ? dirname(override) : join(home, ".pi-mobile", "sessions"),
    name: env.PI_MOBILE_NAME?.trim() || "",
    approve: env.PI_MOBILE_APPROVE === "1",
  };
}

/**
 * PI_BIN_ARGS is space-separated. Relative script paths are resolved against the server's
 * launch directory, because the child runs with `cwd` set to the workspace.
 */
function resolveExtraArgs(raw: string): string[] {
  const tokens = raw.split(/\s+/).filter(Boolean);
  return tokens.map((token) => {
    if (token.startsWith("/") || token.startsWith("-")) return token;
    const candidate = `${process.cwd()}/${token}`;
    return existsSync(candidate) ? candidate : token;
  });
}
