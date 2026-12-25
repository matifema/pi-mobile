import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { CLIENT_QUEUE_LIMIT, EventClient, EventHub } from "../server/rpc";
import { PiSupervisor } from "../server/session";
import { defaultSessionDir } from "../server/sessions";
import piMobileExtension from "../server/pi-extension";
import { MAX_UPLOAD_BYTES, safeUploadName } from "../server/uploads";
import { highlight } from "../web/highlight.js";
import { escapeHtml, renderMarkdown } from "../web/markdown.js";
import { joinUploads, splitUploads } from "../web/uploads.js";

const REPO = resolve(import.meta.dir, "..");
const BUN = process.execPath;
const PORT = 8790;
const BASE = `http://127.0.0.1:${PORT}`;

interface Envelope {
  seq: number;
  at: number;
  type: string;
  [key: string]: any;
}

class SseClient {
  events: Envelope[] = [];
  private cursor = 0;
  private waiters: Array<() => void> = [];
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private closed = false;
  error: unknown = null;

  constructor(response: Response) {
    this.reader = response.body!.getReader();
    void this.pump();
  }

  private async pump(): Promise<void> {
    const decoder = new TextDecoder();
    let buffered = "";
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffered += decoder.decode(value, { stream: true });
        for (;;) {
          const index = buffered.indexOf("\n\n");
          if (index < 0) break;
          const block = buffered.slice(0, index);
          buffered = buffered.slice(index + 2);
          let data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("data: ")) data += line.slice(6);
          }
          if (data) {
            try {
              this.events.push(JSON.parse(data));
            } catch {
              // ignore malformed frame
            }
          }
          this.notify();
        }
      }
    } catch (error) {
      this.error = error;
    } finally {
      this.closed = true;
      this.notify();
    }
  }

  private notify(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }

  private async changed(): Promise<void> {
    await new Promise<void>((wake) => this.waiters.push(wake));
  }

  async waitFor(predicate: (event: Envelope) => boolean, timeoutMs = 10_000): Promise<Envelope> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      for (let index = this.cursor; index < this.events.length; index += 1) {
        if (predicate(this.events[index])) {
          this.cursor = index + 1;
          return this.events[index];
        }
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`SSE timeout; last events: ${this.summary()}`);
      await Promise.race([
        this.changed(),
        new Promise<void>((wake) => setTimeout(wake, Math.min(remaining, 250))),
      ]);
      if (this.closed && this.cursor >= this.events.length) {
        throw new Error(`SSE closed; events: ${this.summary()}`);
      }
    }
  }

  async take(count: number, timeoutMs = 5000): Promise<Envelope[]> {
    const taken: Envelope[] = [];
    while (taken.length < count) {
      const next = await this.waitFor(() => true, timeoutMs);
      taken.push(next);
    }
    return taken;
  }

  async takeNonComment(timeoutMs = 5000): Promise<Envelope> {
    return this.waitFor(() => true, timeoutMs);
  }

  summary(): string {
    return this.events.map((event) => `${event.seq}:${event.type}`).join(", ").slice(-600);
  }

  close(): void {
    void this.reader.cancel().catch(() => {});
  }
}

let workDir: string;
let webDir: string;
let server: ReturnType<typeof Bun.spawn> | null = null;
let serverLogs = "";
let cookie = "";
let token = "";
let sse: SseClient;
let firstBootstrap: any;

/** POST a chunked body (no Content-Length), so the server must measure bytes as it reads. */
function chunkedPost(path: string, body: string, fillerBytes = 0): Promise<Response> {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(body));
      const filler = new Uint8Array(1024 * 1024).fill(0x78);
      for (let sent = 0; sent < fillerBytes; sent += filler.byteLength) controller.enqueue(filler);
      controller.close();
    },
  });
  return fetch(`${BASE}${path}`, {
    method: "POST",
    body: stream,
    duplex: "half",
    headers: authHeaders({ "content-type": "application/json" }),
  } as RequestInit & { duplex: "half" });
}

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { cookie, ...extra };
}

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    ...init,
    headers: authHeaders({ "content-type": "application/json", ...(init.headers as Record<string, string>) }),
  });
}

async function waitForHealth(timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/healthz`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await Bun.sleep(100);
  }
  throw new Error(`server did not start: ${serverLogs}`);
}

async function collectLogs(): Promise<void> {
  const proc = server;
  if (!proc) return;
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of stream) serverLogs += decoder.decode(chunk, { stream: true });
    } catch {
      // ignore
    }
  };
  void read(proc.stdout as ReadableStream<Uint8Array>);
  void read(proc.stderr as ReadableStream<Uint8Array>);
}

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), "pi-mobile-test-"));
  webDir = join(workDir, "web");
  mkdirSync(webDir, { recursive: true });
  writeFileSync(join(webDir, "index.html"), "<!doctype html><html><body>pi mobile test shell</body></html>");
  writeFileSync(join(webDir, "sw.js"), "self.addEventListener('fetch', () => {});\n");

  server = Bun.spawn([BUN, "server/index.ts"], {
    cwd: REPO,
    env: {
      ...process.env,
      HOME: workDir,
      PI_MOBILE_HOME: workDir,
      PI_MOBILE_CWD: workDir,
      PI_MOBILE_WEB_DIR: webDir,
      PI_MOBILE_NAME: "test chat",
      PI_BIN: BUN,
      PI_BIN_ARGS: "test/fake-pi.ts",
      FAKE_PI_BOOTSTRAP_EVENT: "1",
      FAKE_PI_CANCEL_NEW_SESSION: "1",
      PORT: String(PORT),
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  void collectLogs();
  await waitForHealth();
  token = readFileSync(join(workDir, ".pi-mobile", "token"), "utf8").trim();
});

afterAll(async () => {
  sse?.close();
  const proc = server;
  server = null;
  if (proc) {
    proc.kill("SIGTERM");
    const exited = await Promise.race([
      proc.exited.then(() => true),
      Bun.sleep(5000).then(() => false),
    ]);
    if (!exited) proc.kill("SIGKILL");
  }
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

describe("acceptance #1", () => {
  test("login rejects a wrong token and sets an HMAC cookie", async () => {
    const bad = await fetch(`${BASE}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "nope" }),
    });
    expect(bad.status).toBe(401);

    const good = await fetch(`${BASE}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    expect(good.status).toBe(200);
    const setCookie = good.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("pm_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");

    const rawToken = setCookie.match(/pm_session=([^;]+)/)?.[1];
    expect(rawToken).toBeTruthy();
    expect(rawToken).not.toBe(token);
    cookie = `pm_session=${rawToken}`;

    const redirect = await fetch(`${BASE}/api/login?token=${token}`, { redirect: "manual" });
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("/");
    expect(redirect.headers.get("set-cookie")).toContain("pm_session=");

    const badRedirect = await fetch(`${BASE}/api/login?token=wrong`, { redirect: "manual" });
    expect(badRedirect.status).toBe(401);

    const health = await fetch(`${BASE}/healthz`);
    expect(health.status).toBe(200);
    const healthBody = await health.json();
    expect(healthBody.ok).toBe(true);
    expect(typeof healthBody.piRunning).toBe("boolean");
  }, 15_000);

  test("bootstrap returns state, models, skills and stats", async () => {
    const response = await api("/api/bootstrap");
    expect(response.status).toBe(200);
    const body = await response.json();
    firstBootstrap = body;
    expect(body.ok).toBe(true);
    expect(body.state.model.id).toBe("fake-model");
    expect(body.state.thinkingLevel).toBe("medium");
    expect(body.models.length).toBeGreaterThanOrEqual(2);
    expect(body.commands.map((command: any) => command.name)).toContain("skill:pptx");
    expect(body.commands.map((command: any) => command.source)).toContain("extension");
    expect(body.thinkingLevels).toContain("medium");
    expect(body.workspace).toBe(workDir);
    expect(body.version).toBe("1.0.0");
    expect(body.lastSeq).toBeGreaterThan(0);
    expect(body.stats.contextUsage.contextWindow).toBe(64000);
  }, 20_000);

  test("bootstrap snapshots lastSeq before its reads", async () => {
    // fake pi emits `bootstrap-race` while answering the first get_messages.
    const response = await fetch(`${BASE}/api/events`, { headers: authHeaders() });
    const client = new SseClient(response);
    const race = await client.waitFor(
      (event) => event.type === "log" && event.message === "bootstrap-race",
      10_000,
    );
    client.close();
    expect(firstBootstrap).toBeTruthy();
    expect(firstBootstrap.lastSeq).toBeLessThan(race.seq);
  }, 15_000);

  test("prompt streams deltas and settles over SSE", async () => {
    const response = await fetch(`${BASE}/api/events`, { headers: authHeaders() });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    sse = new SseClient(response);

    const prompt = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "hello" }),
    });
    expect(prompt.status).toBe(200);
    expect((await prompt.json()).disposition).toBe("started");

    const settled = await sse.waitFor((event) => event.type === "agent_settled");
    expect(settled.aborted).toBe(false);

    const window = sse.events;
    const types = new Set(window.map((event) => event.type));
    expect(types.has("message_start")).toBe(true);
    expect(types.has("message_update")).toBe(true);
    expect(types.has("message_end")).toBe(true);
    expect(types.has("turn_end")).toBe(true);
    expect(types.has("agent_end")).toBe(true);

    const deltas = window
      .filter((event) => event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta")
      .map((event) => event.assistantMessageEvent.delta);
    expect(deltas.join("")).toBe("echo: hello");

    const userMessage = window.find(
      (event) => event.type === "message_start" && event.message?.role === "user",
    );
    expect(userMessage?.message.content).toBe("hello");
  }, 20_000);

  test("image prompt keeps base64 intact end to end", async () => {
    const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const start = sse.events.length;
    const prompt = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({
        message: "what is this?",
        images: [{ data: base64, mimeType: "image/png" }],
      }),
    });
    expect(prompt.status).toBe(200);
    await sse.waitFor((event) => event.type === "agent_settled");

    const userEvent = sse.events
      .slice(start)
      .find((event) => event.type === "message_start" && event.message?.role === "user");
    expect(userEvent).toBeTruthy();
    const image = userEvent!.message.content.find((block: any) => block.type === "image");
    expect(image.data).toBe(base64);
    expect(image.mimeType).toBe("image/png");
  }, 20_000);

  test("/skill: commands pass through unchanged", async () => {
    const start = sse.events.length;
    const prompt = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "/skill:pptx deck" }),
    });
    expect(prompt.status).toBe(200);
    await sse.waitFor((event) => event.type === "agent_settled");

    const userEvent = sse.events
      .slice(start)
      .find((event) => event.type === "message_start" && event.message?.role === "user");
    expect(userEvent!.message.content).toBe("/skill:pptx deck");
    const text = sse.events
      .slice(start)
      .filter((event) => event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta")
      .map((event) => event.assistantMessageEvent.delta)
      .join("");
    expect(text).toContain("expanded /skill:pptx deck");
  }, 20_000);

  test("streaming prompt is 409 unless steered", async () => {
    const prompt = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "__slow__" }),
    });
    expect(prompt.status).toBe(200);
    await sse.waitFor(
      (event) => event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta",
    );

    const conflict = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "while streaming" }),
    });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error).toBe("streaming");

    const steer = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "steer me", behavior: "steer" }),
    });
    expect(steer.status).toBe(200);
    expect((await steer.json()).disposition).toBe("queued");
    const queueEvent = await sse.waitFor((event) => event.type === "queue_update");
    expect(queueEvent.steering).toContain("steer me");
    await sse.waitFor((event) => event.type === "agent_settled");
  }, 20_000);

  test("dialog roundtrip via /api/dialog", async () => {
    const prompt = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "__ask__" }),
    });
    expect(prompt.status).toBe(200);
    const dialog = await sse.waitFor((event) => event.type === "dialog");
    expect(dialog.request.method).toBe("confirm");

    const bootstrap = await api("/api/bootstrap");
    const bootstrapBody = await bootstrap.json();
    expect(bootstrapBody.dialogs.some((entry: any) => entry.id === dialog.request.id)).toBe(true);

    const response = await api("/api/dialog", {
      method: "POST",
      body: JSON.stringify({ id: dialog.request.id, confirmed: true }),
    });
    expect(response.status).toBe(200);
    const resolved = await sse.waitFor((event) => event.type === "dialog_resolved");
    expect(resolved.id).toBe(dialog.request.id);
    await sse.waitFor((event) => event.type === "agent_settled");

    const text = sse.events
      .filter((event) => event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta")
      .map((event) => event.assistantMessageEvent.delta)
      .join("");
    expect(text.endsWith("confirmed")).toBe(true);
  }, 20_000);

  test("abort stops the stream and settles aborted", async () => {
    const prompt = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "__slow__" }),
    });
    expect(prompt.status).toBe(200);
    await sse.waitFor(
      (event) => event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta",
    );
    const abort = await api("/api/abort", { method: "POST", body: "{}" });
    expect(abort.status).toBe(200);
    const settled = await sse.waitFor((event) => event.type === "agent_settled");
    expect(settled.aborted).toBe(true);
  }, 20_000);

  test("SSE resumes with Last-Event-ID and resyncs when too old", async () => {
    const last = sse.events[sse.events.length - 1];
    const resume = await fetch(`${BASE}/api/events`, {
      headers: authHeaders({ "last-event-id": String(last.seq - 2) }),
    });
    const resumed = new SseClient(resume);
    const first = await resumed.takeNonComment();
    expect(first.seq).toBe(last.seq - 1);
    const second = await resumed.takeNonComment();
    expect(second.seq).toBe(last.seq);
    resumed.close();

    const stale = await fetch(`${BASE}/api/events`, {
      headers: authHeaders({ "last-event-id": "-1" }),
    });
    const staleClient = new SseClient(stale);
    const resync = await staleClient.takeNonComment();
    expect(resync.type).toBe("resync");
    staleClient.close();
  }, 15_000);

  test("sessions list exposes the fake session", async () => {
    const response = await api("/api/sessions");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.cwd).toBe(workDir);
    expect(body.sessions.length).toBeGreaterThanOrEqual(1);
    expect(body.sessions[0].path.startsWith(join(workDir, ".pi-mobile", "sessions"))).toBe(true);
    expect(body.sessions[0].name).toBe("test chat");
    expect(typeof body.sessions[0].preview).toBe("string");
    expect(typeof body.sessions[0].mtime).toBe("number");
    expect(body.sessions[0].size).toBeGreaterThan(0);
  }, 15_000);

  test("chats get a readable title and preview, and can be renamed and set aside", async () => {
    const post = (path: string, body: unknown) =>
      fetch(`${BASE}${path}`, {
        method: "POST",
        headers: authHeaders({ "content-type": "application/json" }),
        body: JSON.stringify(body),
      });
    const listed = async (path: string) =>
      (await (await api("/api/sessions")).json()).sessions.find((session: any) => session.path === path);

    // The shape pi writes, including the name pi-mobile used to give every chat.
    const path = join(defaultSessionDir(workDir!, workDir!), "2026-01-01T09-00-00-000Z_old.jsonl");
    const message = (id: string, parentId: string, role: string, text: string) => ({
      type: "message", id, parentId, timestamp: "2026-01-01T09:00:00.000Z",
      message: { role, content: [{ type: "text", text }] },
    });
    const entries = [
      { type: "session", version: 3, id: "old", timestamp: "2026-01-01T09:00:00.000Z", cwd: workDir },
      { type: "session_info", id: "a1", parentId: null, timestamp: "2026-01-01T09:00:00.000Z", name: "mobile" },
      message("a2", "a1", "user", "Fix the **login** page\n\nUploaded files:\n- /tmp/up/shot.png"),
      message("a3", "a2", "assistant", "## Done\n\n- The `token` field [works](https://example.com) now"),
    ];
    writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
    utimesSync(path, 1_767_258_000, 1_767_258_000);

    const before = await listed(path);
    expect(before.name).toBe("Fix the login page shot.png");
    expect(before.preview).toBe("Done The token field works now");

    expect((await post("/api/rename-session", { path, name: "  Login\n page " })).status).toBe(200);
    const renamed = await listed(path);
    expect(renamed.name).toBe("Login page");
    expect(renamed.mtime).toBe(before.mtime);
    const last = JSON.parse(readFileSync(path, "utf8").trim().split("\n").at(-1)!);
    expect(last).toMatchObject({ type: "session_info", parentId: "a3", name: "Login page" });
    expect((await post("/api/rename-session", { path, name: " " })).status).toBe(400);

    // Only chats: never the token or any other file on the computer.
    const secret = join(workDir!, ".pi-mobile", "token");
    const outside = join(workDir!, "outside.jsonl");
    writeFileSync(outside, "{}\n");
    symlinkSync(outside, join(defaultSessionDir(workDir!, workDir!), "link.jsonl"));
    for (const target of [secret, outside, join(defaultSessionDir(workDir!, workDir!), "link.jsonl"), join(defaultSessionDir(workDir!, workDir!), "argv.json")]) {
      expect((await post("/api/delete-session", { path: target })).status).toBe(404);
      expect((await post("/api/rename-session", { path: target, name: "x" })).status).toBe(404);
      expect(existsSync(target)).toBe(true);
    }
    unlinkSync(join(defaultSessionDir(workDir!, workDir!), "link.jsonl"));

    const removed = await post("/api/delete-session", { path });
    expect(await removed.json()).toEqual({ ok: true, wasOpen: false });
    expect(await listed(path)).toBeUndefined();
    expect(existsSync(join(workDir!, ".pi-mobile", "deleted-chats", "2026-01-01T09-00-00-000Z_old.jsonl"))).toBe(true);
  }, 15_000);

  test("the context breakdown measures pi's own part and adds up to pi's total", async () => {
    const { contextBreakdown } = await import("../web/context.js");
    const text = (tokens: number) => "word".repeat(tokens);
    const messages = [
      { role: "user", content: text(100) },
      { role: "assistant", usage: { input: 1000, cacheRead: 9100, cacheWrite: 0 }, content: [{ type: "thinking", thinking: text(200) }, { type: "text", text: text(100) }] },
      { role: "toolResult", content: [{ type: "text", text: text(600) }] },
    ];
    const sum = (parts: Record<string, number>) => Object.values(parts).reduce((total, tokens) => total + tokens, 0);
    // 10,100 tokens went out with a 100-token question, so 10,000 were pi's.
    const { parts, free } = contextBreakdown(messages, { tokens: 11_000, contextWindow: 32_000 });
    expect(parts).toEqual({ setup: 10_000, you: 100, thinking: 200, replies: 100, tools: 600 });
    expect(free).toBe(21_000);
    // Dense text: the conversation stretches to fill what pi reports.
    const dense = contextBreakdown(messages, { tokens: 11_500, contextWindow: 32_000 }).parts;
    expect(dense.setup).toBe(10_000);
    expect(dense.tools).toBe(900);
    // Right after shortening pi reports nothing, and older usage no longer applies.
    const after = [{ role: "compactionSummary", summary: "…" }, ...messages];
    expect(sum(contextBreakdown(after, { tokens: null, contextWindow: 32_000 }).parts)).toBe(1000);
    expect(contextBreakdown(after, { tokens: 5000, contextWindow: 32_000 }).parts.setup).toBe(4000);
    expect(contextBreakdown([], undefined)).toMatchObject({ used: 0, window: 0, free: 0 });
  });

  test("settings: compaction, storage and signing out", async () => {
    const post = (path: string, body: unknown = {}) =>
      fetch(`${BASE}${path}`, {
        method: "POST",
        headers: authHeaders({ "content-type": "application/json" }),
        body: JSON.stringify(body),
      });
    expect((await post("/api/auto-compaction", { enabled: "no" })).status).toBe(400);
    expect((await post("/api/auto-compaction", { enabled: false })).status).toBe(200);
    expect((await (await api("/api/bootstrap")).json()).state.autoCompactionEnabled).toBe(false);
    await post("/api/auto-compaction", { enabled: true });

    const uploads = join(workDir!, ".pi-mobile", "uploads");
    mkdirSync(uploads, { recursive: true, mode: 0o700 });
    mkdirSync(join(uploads, "kept"));
    writeFileSync(join(uploads, "one.txt"), "12345");
    const { uploads: usage } = await (await api("/api/storage")).json();
    expect(usage.count).toBeGreaterThanOrEqual(1);
    expect(usage.bytes).toBeGreaterThanOrEqual(5);
    expect((await (await post("/api/clear-uploads")).json()).deleted).toBe(usage.count);
    expect((await (await api("/api/storage")).json()).uploads).toEqual({ count: 0, bytes: 0 });
    expect(existsSync(join(uploads, "kept"))).toBe(true);

    const out = await post("/api/logout");
    expect(out.headers.get("set-cookie")).toMatch(/^pm_session=;.*Max-Age=0/);
    expect((await fetch(`${BASE}/api/logout`, { method: "POST" })).status).toBe(401);
  }, 15_000);

  test("static shell and service worker are served", async () => {
    const index = await fetch(`${BASE}/`);
    expect(index.status).toBe(200);
    expect(index.headers.get("content-type")).toContain("text/html");
    expect(await index.text()).toContain("pi mobile test shell");

    const sw = await fetch(`${BASE}/sw.js`);
    expect(sw.status).toBe(200);
    expect(sw.headers.get("content-type")).toContain("javascript");
    expect(sw.headers.get("cache-control")).toBe("no-store");

    const missing = await fetch(`${BASE}/api/nope`, { headers: authHeaders() });
    expect(missing.status).toBe(404);
    expect((await missing.json()).error).toBe("not found");

    const unauthenticated = await fetch(`${BASE}/api/bootstrap`);
    expect(unauthenticated.status).toBe(401);
  }, 15_000);

  test("file downloads resolve against the workspace and refuse directories", async () => {
    writeFileSync(join(workDir!, "artifact.txt"), "downloaded\n");

    const ok = await fetch(`${BASE}/api/file?path=artifact.txt`, { headers: authHeaders() });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("downloaded\n");
    expect(ok.headers.get("content-disposition")).toContain("attachment");
    expect(ok.headers.get("content-disposition")).toContain('filename="artifact.txt"');

    const inline = await fetch(
      `${BASE}/api/file?path=${encodeURIComponent(join(workDir!, "artifact.txt"))}&inline=1`,
      { headers: authHeaders() },
    );
    expect(inline.status).toBe(200);
    expect(inline.headers.get("content-disposition")).toStartWith("inline");

    const dir = await fetch(`${BASE}/api/file?path=${encodeURIComponent(workDir!)}`, { headers: authHeaders() });
    expect(dir.status).toBe(400);

    const anonymous = await fetch(`${BASE}/api/file?path=artifact.txt`);
    expect(anonymous.status).toBe(401);
  }, 15_000);

  test("pi is started with the extension that says it is used through pi-mobile", async () => {
    const argv = JSON.parse(readFileSync(join(defaultSessionDir(workDir!, workDir!), "argv.json"), "utf8")) as string[];
    const extension = argv[argv.indexOf("--extension") + 1];
    expect(extension).toBe(join(REPO, "server", "pi-extension.ts"));
    expect(existsSync(extension)).toBe(true);
  });

  test("the extension adds its own prompt section and keeps the others", async () => {
    const handlers: Record<string, (event: any) => any> = {};
    piMobileExtension({ on: (name: string, handler: (event: any) => any) => (handlers[name] = handler) } as any);
    const options: any = { sections: { mine: "kept" }, appendSystemPrompt: "also kept" };
    const result = await handlers.before_agent_start({ systemPromptOptions: options });
    expect(result?.systemPrompt).toBeUndefined();
    expect(options.sections.mine).toBe("kept");
    expect(options.appendSystemPrompt).toBe("also kept");
    expect(options.sections.pi_mobile).toContain("pi-mobile");
    expect(options.sections.pi_mobile).toContain("[report.pdf](/absolute/path/report.pdf)");
    const bare: any = {};
    await handlers.before_agent_start({ systemPromptOptions: bare });
    expect(bare.sections.pi_mobile).toContain("pi-mobile");
  });

  test("uploads are saved privately, never overwrite, and download back unchanged", async () => {
    const bytes = new Uint8Array(3 * 1024 * 1024).map((_, i) => (i * 31) % 251);
    const send = (name: string, body: BodyInit, headers: Record<string, string> = authHeaders()) =>
      fetch(`${BASE}/api/upload?name=${encodeURIComponent(name)}`, { method: "POST", headers, body });
    const first = await send("my report (1).pdf", bytes);
    expect(first.status).toBe(200);
    const saved = await first.json();
    const dir = join(workDir!, ".pi-mobile", "uploads");
    expect(saved).toEqual({ ok: true, path: join(dir, "my_report_1_.pdf"), name: "my_report_1_.pdf", size: bytes.length });
    expect(statSync(saved.path).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);

    const second = await (await send("my report (1).pdf", "other")).json();
    expect(second.path).toBe(join(dir, "my_report_1_-2.pdf"));

    const back = await fetch(`${BASE}/api/file?path=${encodeURIComponent(saved.path)}`, { headers: authHeaders() });
    expect(Buffer.from(await back.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true);

    const escape = await (await send("../../.ssh/authorized_keys", "x")).json();
    expect(dirname(escape.path)).toBe(dir);
    expect((await (await send("empty.txt", "")).json()).size).toBe(0);
    expect((await send("a.txt", "x", {})).status).toBe(401);
    expect((await fetch(`${BASE}/api/upload`, { method: "POST", headers: authHeaders(), body: "x" })).status).toBe(400);
  }, 15_000);

  test("upload names are safe on disk and in a shell", () => {
    expect(safeUploadName("caffè 2026.csv")).toBe("caffè_2026.csv");
    expect(safeUploadName("..")).toBe("file");
    expect(safeUploadName(".env")).toBe("env");
    expect(safeUploadName("a\n- /etc/passwd")).toBe("passwd");
    expect(safeUploadName("C:\\x\\y.txt")).toBe("y.txt");
    expect(safeUploadName("--help; rm.txt")).toBe("help_rm.txt");
    const long = safeUploadName(`${"è".repeat(400)}.tar`);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
    expect(long).toEndWith(".tar");
    expect(MAX_UPLOAD_BYTES).toBeGreaterThan(100 * 1024 * 1024);
  });

  test("uploaded paths travel in the message and split back out for display", () => {
    const paths = ["/home/u/.pi-mobile/uploads/a.pdf", "/home/u/.pi-mobile/uploads/b.csv"];
    expect(splitUploads(joinUploads("Compare these", paths))).toEqual({ text: "Compare these", paths });
    expect(splitUploads(joinUploads("", paths))).toEqual({ text: "", paths });
    expect(joinUploads("plain", [])).toBe("plain");
    expect(splitUploads("plain")).toEqual({ text: "plain", paths: [] });
    expect(splitUploads("Uploaded files:\n- /a\nmore words").paths).toEqual([]);
  });

  test("local links download files whose names have spaces or underscores", () => {
    const href = (markdown: string) => /href="([^"]+)"/.exec(renderMarkdown(markdown))?.[1];
    expect(href("[r](/tmp/my%20report.pdf)")).toBe("/api/file?path=%2Ftmp%2Fmy%20report.pdf");
    expect(href("[r](</tmp/my report (1).pdf>)")).toBe("/api/file?path=%2Ftmp%2Fmy%20report%20(1).pdf");
    expect(href("[r](/tmp/100%.txt)")).toBe("/api/file?path=%2Ftmp%2F100%25.txt");
    expect(renderMarkdown("[r](_out_.pdf)")).not.toContain("<em>");
    expect(renderMarkdown("[r](<javascript:alert(1)>)")).not.toContain("<a ");
    expect(renderMarkdown("[site](https://example.com/a%20b)")).toContain('href="https://example.com/a%20b"');
  });

  test("code colouring never changes or unescapes the code", () => {
    const samples: Record<string, string> = {
      ts: 'const a = `x ${b}\n<i>`; // "note" <b>\nif (a < 10) run("</code>", 0xff);',
      python: 'def f(x):\n    """doc <b>"""\n    return x # it\'s',
      bash: 'for f in *.ts; do echo "$f" ${HOME}/a#b; done # end',
      json: '{"a": "b", "n": -1.5e3, "t": true}',
      sql: "SELECT * FROM t WHERE a = 'x' -- c",
      diff: "--- a\n+++ b\n@@ -1 +1 @@\n-old <b>\n+new",
      constructor: "const <b> = 1",
      ts_unclosed: 'const a = "never closed',
    };
    const unescape = (html: string) =>
      html.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    for (const [name, code] of Object.entries(samples)) {
      const html = highlight(name.replace(/_.*/, ""), code, escapeHtml);
      expect(html.replace(/<span class="t-(?:c|s|n|v|k|f|add|del)">|<\/span>/g, "")).toBe(escapeHtml(code));
      expect(unescape(html.replace(/<[^>]*>/g, ""))).toBe(code);
    }
    expect(highlight("ts", 'const n = run("a")', escapeHtml)).toBe(
      '<span class="t-k">const</span> n = <span class="t-f">run</span>(<span class="t-s">&quot;a&quot;</span>)',
    );
    expect(highlight("json", '{"a": "b"}', escapeHtml)).toContain('<span class="t-k">&quot;a&quot;</span>: <span class="t-s">');
    expect(highlight("text", "const a = 1", escapeHtml)).toBe("const a = 1");

    const started = performance.now();
    for (const nasty of ['"'.repeat(20_000), "/*".repeat(15_000), "a.".repeat(20_000), "`$".repeat(20_000), "\\".repeat(39_000)]) {
      for (const lang of ["ts", "python", "bash", "sql"]) highlight(lang, nasty, escapeHtml);
    }
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  test("a malformed session cookie is 401, not 500", async () => {
    const malformed = await fetch(`${BASE}/api/bootstrap`, {
      headers: { cookie: "pm_session=%" },
    });
    expect(malformed.status).toBe(401);
    expect((await malformed.json()).error).toBe("unauthorized");
  }, 10_000);

  test("chunked request bodies are measured and capped", async () => {
    const small = await chunkedPost("/api/thinking", JSON.stringify({ level: "medium" }));
    expect(small.status).toBe(200);

    const oversized = await chunkedPost(
      "/api/thinking",
      JSON.stringify({ level: "medium" }),
      21 * 1024 * 1024,
    );
    expect(oversized.status).toBe(413);
    expect((await oversized.json()).error).toBe("payload too large");
  }, 60_000);

  test("a timed-out dialog is dropped and resolved", async () => {
    const prompt = await api("/api/prompt", {
      method: "POST",
      body: JSON.stringify({ message: "__ask_timeout__" }),
    });
    expect(prompt.status).toBe(200);
    const dialog = await sse.waitFor(
      (event) => event.type === "dialog" && String(event.request?.id).startsWith("dialog-timeout-"),
      10_000,
    );
    const resolved = await sse.waitFor(
      (event) => event.type === "dialog_resolved" && event.id === dialog.request.id,
      10_000,
    );
    expect(resolved.id).toBe(dialog.request.id);

    const bootstrap = await api("/api/bootstrap");
    const body = await bootstrap.json();
    expect(body.dialogs.some((entry: any) => entry.id === dialog.request.id)).toBe(false);

    const answer = await api("/api/dialog", {
      method: "POST",
      body: JSON.stringify({ id: dialog.request.id, confirmed: true }),
    });
    expect(answer.status).toBe(400);
    await sse.waitFor((event) => event.type === "agent_settled", 10_000);
  }, 20_000);

  test("a large transcript keeps the name it was given last", async () => {
    const listed = await (await api("/api/sessions")).json();
    const sessionDir = dirname(listed.sessions[0].path);
    const bigPath = join(sessionDir, "big-session.jsonl");
    const header = { type: "session", version: 3, id: "big", timestamp: new Date().toISOString(), cwd: workDir };
    const head = { type: "session_info", id: "e1", parentId: null, timestamp: new Date().toISOString(), name: "head-name" };
    const tail = { type: "session_info", id: "e2", parentId: null, timestamp: new Date().toISOString(), name: "tail-name" };
    const filler = `${JSON.stringify({ type: "message", id: "pad", message: { role: "user", content: "pad ".repeat(600) } })}\n`;
    let content = `${JSON.stringify(header)}\n${JSON.stringify(head)}\n`;
    while (content.length < 3 * 1024 * 1024) content += filler;
    content += `${JSON.stringify(tail)}\n`;
    writeFileSync(bigPath, content);

    const body = await (await api("/api/sessions")).json();
    const entry = body.sessions.find((item: any) => item.path === bigPath);
    expect(entry).toBeTruthy();
    expect(entry.name).toBe("tail-name");
    expect(entry.size).toBeGreaterThan(3 * 1024 * 1024);
  }, 20_000);

  test("new-session reports an extension veto", async () => {
    const vetoed = await api("/api/new-session", { method: "POST", body: "{}" });
    expect(vetoed.status).toBe(200);
    expect((await vetoed.json()).cancelled).toBe(true);

    const created = await api("/api/new-session", { method: "POST", body: "{}" });
    expect(created.status).toBe(200);
    expect((await created.json()).cancelled).toBe(false);
  }, 15_000);
});

describe("folder picker", () => {
  test("/api/dirs lists subfolders, hides dotfolders and expands ~", async () => {
    mkdirSync(join(workDir, "alpha"), { recursive: true });
    mkdirSync(join(workDir, "beta"), { recursive: true });

    const response = await api(`/api/dirs?path=${encodeURIComponent("~")}`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.path).toBe(workDir);
    expect(body.home).toBe(workDir);
    expect(body.parent).toBe(dirname(workDir));

    const names = body.dirs.map((dir: any) => dir.name);
    expect(names).toContain("alpha");
    expect(names).toContain("beta");
    expect(names).not.toContain(".pi-mobile");
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })));
    // Every entry carries an absolute path the client can descend into.
    expect(body.dirs.every((dir: any) => dir.path.startsWith(`${workDir}/`))).toBe(true);

    const all = await (await api(`/api/dirs?path=${encodeURIComponent(workDir)}&all=1`)).json();
    expect(all.dirs.map((dir: any) => dir.name)).toContain(".pi-mobile");

    // Files, not folders: the picker must not offer them.
    writeFileSync(join(workDir, "not-a-folder.txt"), "x");
    const file = await api(`/api/dirs?path=${encodeURIComponent(join(workDir, "not-a-folder.txt"))}`);
    expect(file.status).toBe(400);
    expect((await file.json()).error).toBe("not a folder");

    const missing = await api(`/api/dirs?path=${encodeURIComponent(join(workDir, "gone"))}`);
    expect(missing.status).toBe(404);

    const unauthenticated = await fetch(`${BASE}/api/dirs`);
    expect(unauthenticated.status).toBe(401);
  }, 20_000);

  test("/api/workspace refuses while pi is streaming", async () => {
    await api("/api/prompt", { method: "POST", body: JSON.stringify({ message: "__slow__" }) });
    await sse.waitFor((event) => event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta");

    const conflict = await api("/api/workspace", {
      method: "POST",
      body: JSON.stringify({ cwd: join(workDir, "alpha") }),
    });
    expect(conflict.status).toBe(409);
    await sse.waitFor((event) => event.type === "agent_settled", 15_000);

    // Nothing moved: a refused switch must leave the child where it was.
    const bootstrap = await (await api("/api/bootstrap")).json();
    expect(bootstrap.workspace).toBe(workDir);
  }, 30_000);

  test("/api/workspace switches the folder, and a repeat is a no-op", async () => {
    const alpha = join(workDir, "alpha");

    const moved = await api("/api/workspace", { method: "POST", body: JSON.stringify({ cwd: "alpha" }) });
    expect(moved.status).toBe(200);
    const body = await moved.json();
    expect(body.cwd).toBe(alpha);
    expect(body.changed).toBe(true);
    expect(body.sessionDir).toBe(defaultSessionDir(workDir, alpha));

    const bootstrap = await (await api("/api/bootstrap")).json();
    expect(bootstrap.workspace).toBe(alpha);

    const again = await api("/api/workspace", { method: "POST", body: JSON.stringify({ cwd: alpha }) });
    expect(again.status).toBe(200);
    expect((await again.json()).changed).toBe(false);

    const notDir = await api("/api/workspace", { method: "POST", body: JSON.stringify({ cwd: join(workDir, "not-a-folder.txt") }) });
    expect(notDir.status).toBe(400);
  }, 30_000);

  test("/api/sessions groups chats by the folder they ran in", async () => {
    const alpha = join(workDir, "alpha");
    const beta = join(workDir, "beta");
    const alphaDir = defaultSessionDir(workDir, alpha);
    const betaDir = defaultSessionDir(workDir, beta);
    mkdirSync(alphaDir, { recursive: true });
    mkdirSync(betaDir, { recursive: true });

    const write = (dir: string, name: string, cwd: string) => {
      const path = join(dir, name);
      writeFileSync(
        path,
        `${JSON.stringify({ type: "session", version: 3, id: name, timestamp: new Date().toISOString(), cwd })}\n` +
          `${JSON.stringify({ type: "session_info", id: "e1", parentId: null, timestamp: new Date().toISOString(), name })}\n`,
      );
      return path;
    };
    const alphaSession = write(alphaDir, "alpha-chat.jsonl", alpha);
    write(betaDir, "beta-chat.jsonl", beta);

    const listed = await (await api("/api/sessions")).json();
    expect(listed.cwd).toBe(alpha);
    expect(listed.sessions.map((session: any) => session.path)).toContain(alphaSession);
    expect(listed.sessions.map((session: any) => session.path)).not.toContain(join(betaDir, "beta-chat.jsonl"));

    const alphaGroup = listed.folders.find((folder: any) => folder.cwd === alpha);
    const betaGroup = listed.folders.find((folder: any) => folder.cwd === beta);
    expect(alphaGroup).toBeTruthy();
    expect(betaGroup).toBeTruthy();
    expect(alphaGroup.sessions[0].cwd).toBe(alpha);
    // The active folder is listed first.
    expect(listed.folders[0].cwd).toBe(alpha);
  }, 30_000);

  test("/api/open-session moves the child into that chat's folder first", async () => {
    const beta = join(workDir, "beta");
    const betaDir = defaultSessionDir(workDir, beta);
    const betaSession = join(betaDir, "beta-chat.jsonl");

    const opened = await api("/api/open-session", { method: "POST", body: JSON.stringify({ path: betaSession }) });
    expect(opened.status).toBe(200);
    const body = await opened.json();
    expect(body.restarted).toBe(true);
    expect(body.cwd).toBe(beta);

    const bootstrap = await (await api("/api/bootstrap")).json();
    expect(bootstrap.workspace).toBe(beta);
    expect(bootstrap.state.sessionFile).toBe(betaSession);

    const missing = await api("/api/open-session", {
      method: "POST",
      body: JSON.stringify({ path: join(betaDir, "nope.jsonl") }),
    });
    expect(missing.status).toBe(404);

    // Back to the start, so the suite leaves the server where it found it.
    const back = await api("/api/workspace", { method: "POST", body: JSON.stringify({ cwd: workDir }) });
    expect((await back.json()).cwd).toBe(workDir);
  }, 30_000);
});

describe("review regressions", () => {
  test("a slow client drops the oldest envelopes and marks overflow", () => {
    const client = new EventClient();
    const total = CLIENT_QUEUE_LIMIT + 40;
    for (let seq = 1; seq <= total; seq += 1) client.push({ seq, at: 0, type: "log" });
    expect(client.queue.length).toBe(CLIENT_QUEUE_LIMIT);
    // Overflow happened on envelope 501: the oldest was dropped and the stream was closed.
    expect(client.queue[0].seq).toBe(2);
    expect(client.queue[client.queue.length - 1].seq).toBe(CLIENT_QUEUE_LIMIT + 1);
    expect(client.closed).toBe(true);
    expect(client.overflowed).toBe(true);
  });

  test("the replay ring strips image payloads but live clients keep them", async () => {
    const hub = new EventHub();
    const { client } = hub.open(null);
    hub.publishRecord({
      type: "message_end",
      message: { role: "user", content: [{ type: "image", data: "QUJD", mimeType: "image/png" }] },
    });
    const live = (await client.next()) as any;
    expect(live.message.content[0].data).toBe("QUJD");
    const [replayed] = hub.recent().slice(-1) as any[];
    expect(replayed.message.content[0].data).toBe("");
    expect(replayed.message.content[0].mimeType).toBe("image/png");
  });

  test("a degraded command cache treats slash commands as passthrough", () => {
    const supervisor = new PiSupervisor({
      bin: "pi",
      extraArgs: [],
      workspace: workDir,
      sessionDir: workDir,
      sessionDirOverride: true,
      name: "test",
      approve: false,
    });
    expect(supervisor.isExtensionCommand("/deploy")).toBe(true);
    expect(supervisor.isExtensionCommand("deploy")).toBe(false);
  });
});
