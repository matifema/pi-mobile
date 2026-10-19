import { randomUUID } from "node:crypto";
import type { FileSink, Subprocess } from "bun";

const DIALOG_METHODS = new Set(["select", "confirm", "input", "editor"]);

export class RpcError extends Error {
  command: string;
  constructor(command: string, message: string) {
    super(message);
    this.name = "RpcError";
    this.command = command;
  }
}

export interface Envelope {
  seq: number;
  at: number;
  type: string;
  [key: string]: unknown;
}

export const RING_LIMIT = 2000;
export const CLIENT_QUEUE_LIMIT = 500;
const MAX_STRIP_DEPTH = 8;

/** Clone an envelope, replacing base64 image payloads with an empty string. */
function stripImagePayloads(value: unknown, depth = 0): any {
  if (depth > MAX_STRIP_DEPTH || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => stripImagePayloads(item, depth + 1));
  const record = value as Record<string, unknown>;
  const clone: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record)) {
    if (key === "data" && record.type === "image" && typeof item === "string") {
      clone[key] = "";
      continue;
    }
    clone[key] = stripImagePayloads(item, depth + 1);
  }
  return clone;
}

/**
 * One SSE subscriber. Overflow drops the oldest envelope and closes the stream, so the phone
 * reconnects with Last-Event-ID and replays from the ring. Bounded memory is the point: an
 * image payload is stripped from the ring, and the live queue is capped here.
 */
export class EventClient {
  queue: Envelope[] = [];
  closed = false;
  overflowed = false;
  private wake: (() => void) | null = null;

  push(envelope: Envelope): void {
    if (this.closed) return;
    if (this.queue.length >= CLIENT_QUEUE_LIMIT) {
      // Keep the newest envelopes: a briefly slow phone should lose the oldest, not everything.
      this.queue.shift();
      this.overflowed = true;
      this.closed = true;
      this.queue.push(envelope);
      this.wake?.();
      return;
    }
    this.queue.push(envelope);
    this.wake?.();
  }

  close(): void {
    this.closed = true;
    this.wake?.();
  }

  async next(): Promise<Envelope | null> {
    for (;;) {
      if (this.queue.length > 0) return this.queue.shift()!;
      if (this.closed) return null;
      await new Promise<void>((resolve) => {
        this.wake = () => {
          this.wake = null;
          resolve();
        };
      });
    }
  }
}

export class EventHub {
  private ring: Envelope[] = [];
  private seq = 0;
  private clients = new Set<EventClient>();

  get lastSeq(): number {
    return this.seq;
  }

  get oldestSeq(): number {
    return this.ring.length > 0 ? this.ring[0].seq : this.seq + 1;
  }

  get size(): number {
    return this.ring.length;
  }

  publish(type: string, data: Record<string, unknown> = {}): Envelope {
    const envelope: Envelope = { seq: ++this.seq, at: Date.now(), ...data, type };
    // Live clients need the full record (thumbnails render from it); the replay ring does not.
    // Storing base64 images would pin megabytes until 2000 further events arrive.
    this.ring.push(stripImagePayloads(envelope));
    if (this.ring.length > RING_LIMIT) this.ring.splice(0, this.ring.length - RING_LIMIT);
    for (const client of this.clients) client.push(envelope);
    return envelope;
  }

  publishRecord(record: Record<string, unknown>): Envelope {
    return this.publish(String(record.type ?? "unknown"), record);
  }

  /** Allocate an unretained monotonic envelope for a per-connection resync notice. */
  resyncEnvelope(): Envelope {
    return { seq: ++this.seq, at: Date.now(), type: "resync" };
  }

  recent(limit = RING_LIMIT): Envelope[] {
    return this.ring.slice(-limit);
  }

  /**
   * Snapshot replay history and register a live client in one synchronous step, so no
   * envelope can slip between the snapshot and the subscription.
   */
  open(lastEventId: number | null): { backlog: Envelope[]; client: EventClient; resync: boolean } {
    let backlog: Envelope[];
    let resync = false;
    if (lastEventId !== null && Number.isFinite(lastEventId)) {
      if (this.ring.length > 0 && lastEventId < this.ring[0].seq - 1) {
        backlog = [];
        resync = true;
      } else {
        backlog = this.ring.filter((envelope) => envelope.seq > lastEventId);
      }
    } else {
      backlog = this.ring.slice(-200);
    }
    const client = new EventClient();
    this.clients.add(client);
    return { backlog, client, resync };
  }

  close(client: EventClient): void {
    client.close();
    this.clients.delete(client);
  }
}

export class LogRing {
  private entries: Array<{ level: string; message: string; at: number }> = [];
  private limit: number;

  constructor(limit = 200) {
    this.limit = limit;
  }

  add(level: string, message: string): { level: string; message: string; at: number } {
    const entry = { level, message, at: Date.now() };
    this.entries.push(entry);
    if (this.entries.length > this.limit) this.entries.shift();
    return entry;
  }

  recent(): Array<{ level: string; message: string; at: number }> {
    return this.entries.slice();
  }
}

export interface PendingRequest {
  command: string;
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface PiConnectionOptions {
  bin: string;
  args: string[];
  cwd: string;
  hub: EventHub;
  logs: LogRing;
  onExit?: (code: number | null, signal: string | null) => void;
  onEvent?: (record: Record<string, unknown>) => void;
}

/**
 * One child process. Owns JSONL framing, request correlation, dialogs and stderr logging.
 * Framing is byte-oriented: split only on LF and strip an optional CR. Never readline.
 */
export class PiConnection {
  readonly dialogs = new Map<string, Record<string, unknown>>();
  readonly pending = new Map<string, PendingRequest>();
  private options: PiConnectionOptions;
  private process: Subprocess<"pipe", "pipe", "pipe"> | null = null;
  private stdin: FileSink | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private dialogTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private exited = false;
  private disposed = false;
  private shuttingDown = false;
  private lineBuffer: Uint8Array = new Uint8Array(0);
  private decoder = new TextDecoder();
  private exitResolve: (() => void) | null = null;
  readonly done: Promise<void>;

  constructor(options: PiConnectionOptions) {
    this.options = options;
    this.done = new Promise<void>((resolve) => {
      this.exitResolve = resolve;
    });
  }

  get alive(): boolean {
    return this.process !== null && !this.exited;
  }

  start(): void {
    const { bin, args, cwd } = this.options;
    const proc = Bun.spawn([bin, ...args], {
      cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: process.env,
    });
    this.process = proc;
    this.stdin = proc.stdin;

    void this.readStdout(proc.stdout);
    void this.readStderr(proc.stderr);
    void proc.exited.then((code) => this.handleExit(code, proc.signalCode ?? null));
  }

  private handleExit(code: number | null, signal: string | null): void {
    if (this.exited) return;
    this.exited = true;
    this.exitResolve?.();
    this.rejectPending(new RpcError("process", `pi exited (code ${code ?? "null"})`));
    this.dialogs.clear();
    this.clearDialogTimers();
    this.options.onExit?.(code, signal);
  }

  private async readStdout(stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        this.lineBuffer = Buffer.concat([this.lineBuffer, value]);
        for (;;) {
          const index = this.lineBuffer.indexOf(10);
          if (index < 0) break;
          let line = this.lineBuffer.subarray(0, index);
          this.lineBuffer = this.lineBuffer.subarray(index + 1);
          if (line.length > 0 && line[line.length - 1] === 13) line = line.subarray(0, line.length - 1);
          if (line.length === 0) continue;
          const text = this.decoder.decode(line);
          this.handleLine(text);
        }
      }
      if (this.lineBuffer.length > 0) {
        let line = this.lineBuffer;
        this.lineBuffer = new Uint8Array(0);
        if (line[line.length - 1] === 13) line = line.subarray(0, line.length - 1);
        if (line.length > 0) this.handleLine(this.decoder.decode(line));
      }
    } catch (error) {
      this.log("error", `stdout reader failed: ${String(error)}`);
    } finally {
      reader.releaseLock();
    }
  }

  private async readStderr(stream: ReadableStream<Uint8Array>): Promise<void> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (!value) continue;
        buffered += decoder.decode(value, { stream: true });
        for (;;) {
          const index = buffered.indexOf("\n");
          if (index < 0) break;
          const line = buffered.slice(0, index).replace(/\r$/, "");
          buffered = buffered.slice(index + 1);
          if (line.trim()) this.logStderr(line);
        }
      }
      if (buffered.trim()) this.logStderr(buffered.replace(/\r$/, ""));
    } catch {
      // stderr is diagnostic only
    } finally {
      reader.releaseLock();
    }
  }

  private logStderr(line: string): void {
    const level = /error|fatal|exception|traceback|failed/i.test(line) ? "error" : "warn";
    this.log(level, line);
  }

  private log(level: string, message: string): void {
    const entry = this.options.logs.add(level, message);
    // console.error is the server's diagnostic channel; stderr is never protocol data.
    console.error(`[pi:${level}] ${message}`);
    this.options.hub.publish("log", { level: entry.level, message: entry.message });
  }

  private handleLine(text: string): void {
    let record: Record<string, unknown>;
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      record = parsed as Record<string, unknown>;
    } catch {
      this.log("warn", `non-JSON stdout line: ${text.slice(0, 200)}`);
      return;
    }

    if (record.type === "response" && typeof record.id === "string") {
      const pending = this.pending.get(record.id);
      if (pending) {
        this.pending.delete(record.id);
        clearTimeout(pending.timer);
        if (record.success === false) {
          pending.reject(new RpcError(pending.command, String(record.error ?? "pi command failed")));
        } else {
          pending.resolve(record.data ?? {});
        }
        return;
      }
    }

    if (record.type === "extension_ui_request" && typeof record.method === "string" && DIALOG_METHODS.has(record.method)) {
      const id = String(record.id);
      this.dialogs.set(id, record);
      // pi resolves a dialog carrying `timeout` on its own; drop the stale copy at the same time
      // so a later bootstrap cannot re-open it on the phone.
      const timeout = Number(record.timeout);
      if (Number.isFinite(timeout) && timeout > 0) {
        this.clearDialogTimer(id);
        this.dialogTimers.set(
          id,
          setTimeout(() => {
            this.dialogTimers.delete(id);
            if (!this.dialogs.has(id)) return;
            this.dialogs.delete(id);
            this.options.hub.publish("dialog_resolved", { id });
          }, Math.min(timeout, 2_147_483_647)),
        );
      }
      this.options.hub.publish("dialog", { request: record });
      return;
    }

    this.options.onEvent?.(record);
    this.options.hub.publishRecord(record);
  }

  request<T = unknown>(type: string, payload: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    if (this.exited || this.disposed) {
      return Promise.reject(new RpcError(type, "pi is not running"));
    }
    const id = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RpcError(type, `timed out after ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      this.pending.set(id, {
        command: type,
        resolve: resolve as (data: unknown) => void,
        reject,
        timer,
      });
      this.send({ id, type, ...payload }).catch((error: unknown) => {
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);
        clearTimeout(pending.timer);
        this.log("error", `stdin write failed: ${String(error)}`);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  /** Serialise writes so stdin backpressure is observed instead of silently dropped. */
  send(record: Record<string, unknown>): Promise<void> {
    const sink = this.stdin;
    if (!sink) return Promise.reject(new RpcError(String(record.type), "pi stdin is not available"));
    const line = `${JSON.stringify(record)}\n`;
    const write = this.writeChain.then(() => sink.write(line)).then(() => undefined);
    this.writeChain = write.catch(() => undefined);
    return write;
  }

  async respondDialog(id: string, response: { value?: unknown; confirmed?: boolean; cancelled?: boolean }): Promise<boolean> {
    if (!this.dialogs.has(id)) return false;
    this.dialogs.delete(id);
    this.clearDialogTimer(id);
    this.send({ type: "extension_ui_response", id, ...response }).catch((error: unknown) => {
      this.log("error", `dialog response write failed: ${String(error)}`);
    });
    this.options.hub.publish("dialog_resolved", { id });
    return true;
  }

  private clearDialogTimer(id: string): void {
    const timer = this.dialogTimers.get(id);
    if (!timer) return;
    clearTimeout(timer);
    this.dialogTimers.delete(id);
  }

  private clearDialogTimers(): void {
    for (const timer of this.dialogTimers.values()) clearTimeout(timer);
    this.dialogTimers.clear();
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    try {
      await this.request("abort", {}, 3000);
    } catch {
      // already gone or idle
    }
    try {
      await this.writeChain;
      await this.stdin?.close();
    } catch {
      // ignore
    }
    this.clearDialogTimers();
    const proc = this.process;
    if (!proc) return;
    const exited = proc.exited;
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 3000)),
    ]);
    if (timedOut) {
      proc.kill("SIGTERM");
      const stillAlive = await Promise.race([
        exited.then(() => false),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 2000)),
      ]);
      if (stillAlive) proc.kill("SIGKILL");
    }
    this.disposed = true;
  }

  /** Resolve once the child is gone, or after `timeoutMs` if it ignores the signal. */
  async waitForExit(timeoutMs = 3000): Promise<void> {
    if (this.exited) return;
    await Promise.race([this.done, new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))]);
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): void {
    this.disposed = true;
    try {
      this.process?.kill(signal);
    } catch {
      // ignore
    }
  }
}
