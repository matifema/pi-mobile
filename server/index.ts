import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { Auth } from "./auth";
import { listDirectories } from "./dirs";
import { RpcError } from "./rpc";
import { PiSupervisor, resolveSupervisorConfig } from "./session";
import {
  listSessionFolders,
  listSessions,
  readSessionCwd,
  renameSessionFile,
  sessionFileIn,
  setAsideSession,
} from "./sessions";
import { defaultWebRoot, serveStatic } from "./static";
import { clearUploads, MAX_UPLOAD_BYTES, saveUpload, uploadUsage, UploadTooLarge } from "./uploads";
import packageJson from "../package.json" with { type: "json" };

const VERSION = packageJson.version;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_BODY_BYTES = 20 * 1024 * 1024;
// Bun's idleTimeout (max 255 s) tears down a request whose response has not started yet, which
// killed `/api/bash` before pi answered. 0 disables it (verified on Bun 1.4.3), keeping SPEC's
// 10-minute bash request alive; SSE already relies on long-lived responses and its own heartbeat.
const SERVER_IDLE_TIMEOUT = 0;
const BASH_TIMEOUT = 600_000;
// A full LLM summarisation is not a 30 s RPC; give it minutes and report `pending` if it still runs.
const COMPACT_TIMEOUT = 300_000;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

function fail(message: string, status: number): Response {
  return json({ error: message }, status);
}

function assertObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "expected a JSON object");
  }
  return value as Record<string, unknown>;
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  const declared = req.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isFinite(length) && length > MAX_BODY_BYTES) throw new HttpError(413, "payload too large");
  }
  // Measure while streaming: a chunked request has no Content-Length to trust.
  const bytes = await readBody(req);
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new HttpError(400, "invalid JSON body");
  }
  return assertObject(parsed);
}

async function readBody(req: Request): Promise<Uint8Array> {
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let tooLarge = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      // Drain instead of cancelling so the client receives the 413 rather than a reset socket.
      if (total > MAX_BODY_BYTES) tooLarge = true;
      if (!tooLarge) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (tooLarge) throw new HttpError(413, "payload too large");
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// `~` and relative paths are resolved against the workspace, so the phone can link to
// exactly what the agent wrote (`report.pdf`) without knowing the server's cwd.
function expandPath(input: string): string {
  if (input === "~") return homedir();
  if (input.startsWith("~/")) return resolve(homedir(), input.slice(2));
  return resolve(supervisor.workspace, input);
}

function contentDisposition(path: string, inline: boolean): string {
  const name = basename(path);
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const kind = inline ? "inline" : "attachment";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || value.length === 0) throw new HttpError(400, `${key} is required`);
  return value;
}

interface NormalizedImage {
  type: "image";
  data: string;
  mimeType: string;
}

function normalizeImages(raw: unknown): NormalizedImage[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, "images must be an array");
  const images: NormalizedImage[] = [];
  let totalBytes = 0;
  for (const item of raw) {
    const entry = assertObject(item);
    let data = entry.data;
    if (typeof data !== "string" || data.length === 0) throw new HttpError(400, "image data is required");
    let mimeType = typeof entry.mimeType === "string" ? entry.mimeType : "";
    if (data.startsWith("data:")) {
      const comma = data.indexOf(",");
      const meta = comma >= 0 ? data.slice(5, comma) : "";
      const semicolon = meta.indexOf(";");
      if (!mimeType && semicolon >= 0) mimeType = meta.slice(0, semicolon);
      if (comma < 0 || !meta.includes("base64")) throw new HttpError(400, "image data URL must be base64");
      data = data.slice(comma + 1);
    }
    if (!mimeType) mimeType = "image/png";
    const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
    totalBytes += Math.max(0, Math.floor((data.length * 3) / 4) - padding);
    if (totalBytes > MAX_IMAGE_BYTES) throw new HttpError(413, "image payload exceeds 12 MB");
    images.push({ type: "image", data, mimeType });
  }
  return images;
}

const config = resolveSupervisorConfig();
const uploadsDir = join(process.env.PI_MOBILE_HOME || process.env.HOME || ".", ".pi-mobile", "uploads");
const deletedChatsDir = join(process.env.PI_MOBILE_HOME || process.env.HOME || ".", ".pi-mobile", "deleted-chats");
const auth = new Auth();
const supervisor = new PiSupervisor(config);
supervisor.start();

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT || 8787),
  idleTimeout: SERVER_IDLE_TIMEOUT,
  // Only /api/upload may use this much; JSON routes keep their own MAX_BODY_BYTES.
  maxRequestBodySize: MAX_UPLOAD_BYTES + 1024,
  async fetch(req) {
    try {
      const url = new URL(req.url);
      const path = url.pathname;

      if (path === "/healthz" && req.method === "GET") {
        return json({ ok: true, version: VERSION, piRunning: supervisor.piRunning });
      }

      if (path === "/api/login") {
        if (req.method === "POST") {
          const body = await readJson(req);
          if (!auth.isToken(body.token)) return fail("bad token", 401);
          return json({ ok: true }, 200, { "set-cookie": auth.cookieHeader(req) });
        }
        if (req.method === "GET") {
          if (!auth.isToken(url.searchParams.get("token"))) return fail("bad token", 401);
          return new Response(null, {
            status: 302,
            headers: { location: "/", "set-cookie": auth.cookieHeader(req) },
          });
        }
        return fail("method not allowed", 405);
      }

      if (path.startsWith("/api/")) {
        if (!auth.isAuthenticated(req)) return fail("unauthorized", 401);
      }

      if (path === "/api/logout" && req.method === "POST") {
        return json({ ok: true }, 200, { "set-cookie": auth.cookieHeader(req, false) });
      }

      if (path === "/api/bootstrap" && req.method === "GET") {
        const payload = await supervisor.bootstrap();
        return json({ ok: true, ...payload, version: VERSION });
      }

      if (path === "/api/events" && req.method === "GET") {
        return eventStream(req);
      }

      if (path === "/api/prompt" && req.method === "POST") {
        const body = await readJson(req);
        const message = requiredString(body, "message");
        const images = normalizeImages(body.images);
        let behavior: "steer" | "followUp" | undefined;
        if (body.behavior !== undefined && body.behavior !== null) {
          if (body.behavior !== "steer" && body.behavior !== "followUp") {
            throw new HttpError(400, "behavior must be steer or followUp");
          }
          behavior = body.behavior;
        }
        const streaming = supervisor.isStreaming;
        const passthrough = supervisor.isExtensionCommand(message);
        if (streaming && !behavior && !passthrough) return fail("streaming", 409);
        // pi rejects streamingBehavior on slash commands; extension commands must pass through.
        const effective = streaming && !message.startsWith("/") ? behavior : undefined;
        const data = await supervisor.prompt(message, images.length ? images : undefined, effective);
        return json({
          ok: true,
          disposition: data.disposition ?? (effective ? "queued" : "started"),
        });
      }

      if (path === "/api/abort" && req.method === "POST") {
        await supervisor.request("abort", {});
        return json({ ok: true });
      }

      if (path === "/api/dialog" && req.method === "POST") {
        const body = await readJson(req);
        const id = requiredString(body, "id");
        const response: { value?: unknown; confirmed?: boolean; cancelled?: boolean } = {};
        if (body.cancelled !== undefined) response.cancelled = Boolean(body.cancelled);
        if (body.confirmed !== undefined) response.confirmed = Boolean(body.confirmed);
        if (body.value !== undefined) response.value = body.value;
        if (response.cancelled === undefined && response.confirmed === undefined && response.value === undefined) {
          throw new HttpError(400, "value, confirmed or cancelled is required");
        }
        const found = await supervisor.respondDialog(id, response);
        if (!found) return fail("unknown dialog", 400);
        return json({ ok: true });
      }

      if (path === "/api/model" && req.method === "POST") {
        const body = await readJson(req);
        const provider = requiredString(body, "provider");
        const modelId = requiredString(body, "modelId");
        const model = await supervisor.request("set_model", { provider, modelId });
        return json({ ok: true, model });
      }

      if (path === "/api/thinking" && req.method === "POST") {
        const body = await readJson(req);
        const level = requiredString(body, "level");
        await supervisor.request("set_thinking_level", { level });
        return json({ ok: true, level });
      }

      if (path === "/api/compact" && req.method === "POST") {
        const body = await readJson(req);
        const instructions =
          typeof body.instructions === "string"
            ? body.instructions
            : typeof body.customInstructions === "string"
              ? body.customInstructions
              : undefined;
        try {
          const data = await supervisor.request(
            "compact",
            instructions ? { customInstructions: instructions } : {},
            COMPACT_TIMEOUT,
          );
          return json({ ok: true, ...(data as Record<string, unknown>) });
        } catch (error) {
          // pi keeps compacting after our bound; the compaction_end event will finish the story.
          if (error instanceof RpcError && /timed out/i.test(error.message)) {
            return json({ ok: true, pending: true });
          }
          throw error;
        }
      }

      if (path === "/api/new-session" && req.method === "POST") {
        const body = await readJson(req);
        const data = (await supervisor.request("new_session", {})) as Record<string, unknown>;
        const cancelled = data?.cancelled === true;
        if (!cancelled && typeof body.name === "string" && body.name.trim()) {
          await supervisor.request("set_session_name", { name: body.name.trim() });
        }
        return json({ ok: true, cancelled });
      }

      if (path === "/api/switch-session" && req.method === "POST") {
        const raw = requiredString(await readJson(req), "path");
        const sessionPath = isAbsolute(raw) ? resolve(raw) : resolve(supervisor.sessionDir, raw);
        const data = await supervisor.request("switch_session", { sessionPath });
        return json({ ok: true, ...(data as Record<string, unknown>) });
      }

      // A session's cwd is the folder pi must run in: switching to a chat from another folder
      // without restarting the child there would leave every bash call in the wrong directory.
      if (path === "/api/open-session" && req.method === "POST") {
        const body = await readJson(req);
        const raw = requiredString(body, "path");
        const sessionPath = isAbsolute(raw) ? resolve(raw) : resolve(supervisor.sessionDir, raw);
        if (!existsSync(sessionPath) || !statSync(sessionPath).isFile()) throw new HttpError(404, "no such session");
        const cwd = await readSessionCwd(sessionPath);
        let restarted = false;
        if (cwd && cwd !== supervisor.workspace) {
          if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
            throw new HttpError(409, `that chat's folder is gone: ${cwd}`);
          }
          if (supervisor.isStreaming) throw new HttpError(409, "pi is still working; stop it before switching folders");
          await supervisor.setWorkspace(cwd);
          restarted = true;
        }
        const data = await supervisor.request("switch_session", { sessionPath });
        return json({ ok: true, restarted, cwd: supervisor.workspace, ...(data as Record<string, unknown>) });
      }

      if (path === "/api/workspace" && req.method === "POST") {
        const body = await readJson(req);
        const cwd = expandPath(requiredString(body, "cwd"));
        if (!existsSync(cwd) || !statSync(cwd).isDirectory()) throw new HttpError(400, "cwd is not a directory");
        const changed = cwd !== supervisor.workspace;
        if (changed) {
          // Restarting the child mid-turn would silently kill the answer the phone is watching.
          if (supervisor.isStreaming) throw new HttpError(409, "pi is still working; stop it before switching folders");
          await supervisor.setWorkspace(cwd);
        }
        return json({ ok: true, cwd, changed, sessionDir: supervisor.sessionDir });
      }

      if (path === "/api/dirs" && req.method === "GET") {
        const requested = url.searchParams.get("path") || supervisor.workspace;
        if (requested.includes("\0")) throw new HttpError(400, "bad path");
        const target = expandPath(requested);
        let info;
        try {
          info = statSync(target);
        } catch {
          throw new HttpError(404, "no such folder");
        }
        if (!info.isDirectory()) throw new HttpError(400, "not a folder");
        const { dirs, truncated } = await listDirectories(target, url.searchParams.get("all") === "1");
        const parent = dirname(target);
        return json({
          ok: true,
          path: target,
          parent: parent === target ? null : parent,
          home: homedir(),
          dirs,
          truncated,
        });
      }

      if (path === "/api/bash" && req.method === "POST") {
        const body = await readJson(req);
        const command = requiredString(body, "command");
        const data = (await supervisor.request("bash", { command }, BASH_TIMEOUT)) as Record<string, unknown>;
        return json({ ok: true, ...data });
      }

      if (path === "/api/file" && (req.method === "GET" || req.method === "HEAD")) {
        const requested = url.searchParams.get("path");
        if (!requested) return fail("path is required", 400);
        if (requested.includes("\0")) return fail("bad path", 400);
        const target = expandPath(requested);
        let stat;
        try {
          stat = statSync(target);
        } catch {
          return fail("not found", 404);
        }
        // Reject directories and devices/FIFOs: `Bun.file` would happily block on /dev/zero.
        if (!stat.isFile()) return fail("not a regular file", 400);
        const headers: Record<string, string> = {
          "content-type": Bun.file(target).type || "application/octet-stream",
          "content-length": String(stat.size),
          "content-disposition": contentDisposition(target, url.searchParams.get("inline") === "1"),
          "cache-control": "no-store",
        };
        if (req.method === "HEAD") return new Response(null, { headers });
        return new Response(Bun.file(target), { headers });
      }

      // Raw body, not multipart: the file streams to disk without being held in memory.
      if (path === "/api/upload" && req.method === "POST") {
        const name = url.searchParams.get("name");
        if (!name) return fail("name is required", 400);
        try {
          return json({ ok: true, ...(await saveUpload(req.body, name, uploadsDir)) });
        } catch (error) {
          if (error instanceof UploadTooLarge) return fail("file is larger than 500 MB", 413);
          throw error;
        }
      }

      if (path === "/api/sessions" && req.method === "GET") {
        // The phone can run chats in many folders; group them all so an old one is reachable
        // without first switching the workspace back.
        const folders = supervisor.sessionDirOverride
          ? [{ cwd: supervisor.workspace, dir: supervisor.sessionDir, sessions: await listSessions(supervisor.sessionDir) }]
          : await listSessionFolders(supervisor.sessionsRoot, supervisor.sessionDir, supervisor.workspace);
        // `sessions` keeps the old contract: exactly what the active session dir holds.
        const sessions = folders.filter((folder) => folder.dir === supervisor.sessionDir).flatMap((folder) => folder.sessions);
        return json({ ok: true, cwd: supervisor.workspace, sessions, folders });
      }

      if (path === "/api/rename-session" && req.method === "POST") {
        const body = await readJson(req);
        const name = requiredString(body, "name").replace(/\s+/g, " ").trim().slice(0, 120);
        if (!name) throw new HttpError(400, "name is required");
        const file = await chatFile(body);
        if (file === (await openChatFile())) await supervisor.request("set_session_name", { name });
        else await renameSessionFile(file, name);
        return json({ ok: true, name });
      }

      if (path === "/api/delete-session" && req.method === "POST") {
        const file = await chatFile(await readJson(req));
        const wasOpen = file === (await openChatFile());
        if (wasOpen) {
          if (supervisor.isStreaming) throw new HttpError(409, "pi is still working in this chat; stop it first");
          // pi keeps writing to the chat it has open, so it has to leave before the file can.
          const moved = (await supervisor.request("new_session", {})) as Record<string, unknown>;
          if (moved?.cancelled === true) throw new HttpError(409, "an extension kept this chat open");
        }
        await setAsideSession(file, deletedChatsDir);
        return json({ ok: true, wasOpen });
      }

      if (path === "/api/storage" && req.method === "GET") {
        return json({ ok: true, uploads: await uploadUsage(uploadsDir) });
      }

      if (path === "/api/clear-uploads" && req.method === "POST") {
        return json({ ok: true, deleted: await clearUploads(uploadsDir) });
      }

      if (path === "/api/auto-compaction" && req.method === "POST") {
        const { enabled } = await readJson(req);
        if (typeof enabled !== "boolean") throw new HttpError(400, "enabled must be true or false");
        await supervisor.request("set_auto_compaction", { enabled });
        return json({ ok: true, enabled });
      }

      if (path.startsWith("/api/")) return fail("not found", 404);

      const staticResponse = await serveStatic(req, url, defaultWebRoot());
      if (staticResponse) return staticResponse;
      return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    } catch (error) {
      if (error instanceof HttpError) return fail(error.message, error.status);
      if (error instanceof RpcError) return fail(error.message, 400);
      console.error("[server] unhandled error", error);
      return fail(error instanceof Error ? error.message : "internal error", 500);
    }
  },
});

/** The chat a request names. Only files in pi-mobile's own chat folders can be renamed or removed. */
async function chatFile(body: Record<string, unknown>): Promise<string> {
  const root = supervisor.sessionDirOverride ? supervisor.sessionDir : supervisor.sessionsRoot;
  const file = await sessionFileIn(root, requiredString(body, "path"));
  if (!file) throw new HttpError(404, "no such chat");
  return file;
}

async function openChatFile(): Promise<string | null> {
  const state = await supervisor.request<{ sessionFile?: string }>("get_state");
  return state.sessionFile && existsSync(state.sessionFile) ? realpathSync(state.sessionFile) : null;
}

function eventStream(req: Request): Response {
  const raw = req.headers.get("last-event-id");
  const parsed = raw === null ? null : Number.parseInt(raw, 10);
  const lastEventId = parsed !== null && Number.isFinite(parsed) ? parsed : null;
  const { backlog, client, resync } = supervisor.hub.open(lastEventId);
  const encoder = new TextEncoder();
  const hub = supervisor.hub;
  let finished = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cleanup = () => {
    if (finished) return;
    finished = true;
    if (heartbeat) clearInterval(heartbeat);
    hub.close(client);
    try {
      controllerRef?.close();
    } catch {
      // already closed
    }
  };

  const write = (chunk: string): boolean => {
    if (finished || !controllerRef) return false;
    try {
      controllerRef.enqueue(encoder.encode(chunk));
      return true;
    } catch {
      cleanup();
      return false;
    }
  };

  const send = (envelope: { seq: number; at: number; type: string }): boolean =>
    write(`id: ${envelope.seq}\nevent: pi\ndata: ${JSON.stringify(envelope)}\n\n`);

  // `pull` only runs while the stream queue is below its high-water mark, so a phone that
  // stops reading stops the pump; envelopes then accumulate in the capped EventClient queue,
  // which drops the oldest and closes the stream instead of buffering without bound.
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      heartbeat = setInterval(() => {
        write(": ping\n\n");
      }, 25_000);
      if (!write("retry: 3000\n\n")) return;
      for (const envelope of backlog) if (!send(envelope)) return;
      if (resync) send(hub.resyncEnvelope());
    },
    async pull() {
      if (finished) return;
      const envelope = await client.next();
      if (!envelope) {
        cleanup();
        return;
      }
      send(envelope);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}

const loginUrl = `http://127.0.0.1:${server.port}/api/login?token=${auth.token}`;
console.log(`pi-mobile ${VERSION} listening on 127.0.0.1:${server.port}`);
console.log(`workspace: ${supervisor.workspace}`);
console.log(`sessions:  ${supervisor.sessionDir}`);
console.log(`login:     ${loginUrl}`);

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("shutting down...");
  try {
    await supervisor.shutdown();
  } finally {
    server.stop(true);
    process.exit(0);
  }
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
