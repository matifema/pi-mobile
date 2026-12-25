/**
 * Deterministic fake pi speaking the RPC protocol. Used by test/e2e.ts via PI_BIN_ARGS.
 * It never touches the network and answers every command synchronously unless a prompt
 * asks for a slow or interactive run.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
function argValue(flag: string): string | undefined {
  const index = argv.indexOf(flag);
  return index >= 0 ? argv[index + 1] : undefined;
}

const sessionDir = argValue("--session-dir") ?? join(process.cwd(), ".fake-pi-sessions");
const initialName = argValue("--name") ?? "fake session";
let autoCompactionEnabled = true;
mkdirSync(sessionDir, { recursive: true });
writeFileSync(join(sessionDir, "argv.json"), JSON.stringify(argv));

let sessionId = "fake-session-0001";
let sessionName = initialName;
let sessionFile = join(sessionDir, `2026-01-01T00-00-00-000Z_${sessionId}.jsonl`);
let messages: Array<Record<string, unknown>> = [];
let thinkingLevel = "medium";
let isStreaming = false;
let entryCounter = 0;
let messageCounter = 0;
let dialogCounter = 0;
let bootstrapEventSent = false;
let newSessionCancelled = false;

const MODELS = [
  {
    id: "fake-model",
    name: "Fake Model",
    api: "fake",
    provider: "fake",
    baseUrl: "http://127.0.0.1",
    reasoning: true,
    input: ["text", "image"],
    contextWindow: 64000,
    maxTokens: 4096,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
  {
    id: "fake-model-pro",
    name: "Fake Model Pro",
    api: "fake",
    provider: "fake",
    baseUrl: "http://127.0.0.1",
    reasoning: true,
    input: ["text", "image"],
    contextWindow: 200000,
    maxTokens: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  },
];
let currentModel = MODELS[0];

const COMMANDS = [
  { name: "skill:pptx", description: "Build a deck", source: "skill" },
  { name: "fix-tests", description: "Fix failing tests", source: "prompt" },
  { name: "deploy", description: "Deploy the app", source: "extension" },
];

const USAGE = {
  input: 10,
  output: 5,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 15,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function emit(record: Record<string, unknown>): void {
  Bun.stdout.write(`${JSON.stringify(record)}\n`);
}

function respond(command: string, data?: unknown, id?: string): void {
  const record: Record<string, unknown> = { type: "response", command, success: true };
  if (id) record.id = id;
  if (data !== undefined) record.data = data;
  emit(record);
}

function respondError(command: string, error: string, id?: string): void {
  const record: Record<string, unknown> = { type: "response", command, success: false, error };
  if (id) record.id = id;
  emit(record);
}

function writeSessionLine(entry: Record<string, unknown>): void {
  try {
    appendFileSync(sessionFile, `${JSON.stringify(entry)}\n`);
  } catch {
    // sessions are a convenience in the fake
  }
}

function writeSessionHeader(): void {
  const entry = {
    type: "session",
    version: 3,
    id: sessionId,
    timestamp: new Date().toISOString(),
    cwd: process.cwd(),
  };
  try {
    writeFileSync(sessionFile, `${JSON.stringify(entry)}\n`);
  } catch {
    return;
  }
  entryCounter += 1;
  appendFileSync(
    sessionFile,
    `${JSON.stringify({
      type: "session_info",
      id: `e${entryCounter}`,
      parentId: null,
      timestamp: new Date().toISOString(),
      name: sessionName,
    })}\n`,
  );
}

function persistMessage(message: Record<string, unknown>): void {
  entryCounter += 1;
  writeSessionLine({
    type: "message",
    id: `e${entryCounter}`,
    parentId: entryCounter > 1 ? `e${entryCounter - 1}` : null,
    timestamp: new Date().toISOString(),
    message,
  });
}

writeSessionHeader();

interface ActiveRun {
  aborted: boolean;
  finishAborted: () => void;
}

let activeRun: ActiveRun | null = null;
const dialogWaiters = new Map<string, (response: Record<string, unknown>) => void>();

function userMessage(text: string, images: Array<Record<string, unknown>>): Record<string, unknown> {
  const content =
    images.length > 0
      ? [{ type: "text", text }, ...images.map((image) => ({ type: "image", data: image.data, mimeType: image.mimeType }))]
      : text;
  return { role: "user", content, timestamp: Date.now() };
}

function assistantMessage(text: string, stopReason = "stop", extraContent: Array<Record<string, unknown>> = []): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = [];
  if (text) content.push({ type: "text", text });
  content.push(...extraContent);
  return {
    role: "assistant",
    content,
    api: "fake",
    provider: "fake",
    model: currentModel.id,
    usage: USAGE,
    stopReason,
    timestamp: Date.now(),
  };
}

function finish(text: string, extraContent: Array<Record<string, unknown>> = []): Record<string, unknown> {
  const message = assistantMessage(text, "stop", extraContent);
  emit({ type: "message_end", message });
  messages.push(message);
  persistMessage(message);
  emit({ type: "turn_end", message, toolResults: [] });
  emit({ type: "agent_end", messages: [message], willRetry: false });
  emit({ type: "agent_settled", aborted: false });
  isStreaming = false;
  activeRun = null;
  return message;
}

function abortRun(): void {
  if (!activeRun) return;
  const run = activeRun;
  run.aborted = true;
  activeRun = null;
  const message = assistantMessage("", "aborted");
  emit({ type: "message_end", message });
  messages.push(message);
  emit({ type: "turn_end", message, toolResults: [] });
  emit({ type: "agent_end", messages: [message], willRetry: false });
  emit({ type: "agent_settled", aborted: true });
  isStreaming = false;
}

function beginTurn(promptText: string, images: Array<Record<string, unknown>>): Record<string, unknown> {
  isStreaming = true;
  emit({ type: "agent_start" });
  emit({ type: "turn_start" });
  const user = userMessage(promptText, images);
  emit({ type: "message_start", message: user });
  emit({ type: "message_end", message: user });
  messages.push(user);
  persistMessage(user);
  const assistant = assistantMessage("", "pending");
  emit({ type: "message_start", message: assistant });
  emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "start" } });
  return assistant;
}

function textEvent(delta: string): void {
  emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta } });
}

function emitToolEvents(): Array<Record<string, unknown>> {
  const toolCall = {
    type: "toolCall",
    id: "call-1",
    name: "bash",
    arguments: { command: "echo hi" },
  };
  emit({
    type: "message_update",
    usage: USAGE,
    assistantMessageEvent: { type: "toolcall_start", contentIndex: 1, id: "call-1", toolName: "bash" },
  });
  emit({
    type: "message_update",
    usage: USAGE,
    assistantMessageEvent: { type: "toolcall_delta", contentIndex: 1, delta: '{"command":"echo hi"}' },
  });
  emit({
    type: "message_update",
    usage: USAGE,
    assistantMessageEvent: { type: "toolcall_end", contentIndex: 1, toolCall },
  });
  emit({ type: "tool_execution_start", toolCallId: "call-1", toolName: "bash", args: { command: "echo hi" } });
  emit({
    type: "tool_execution_update",
    toolCallId: "call-1",
    toolName: "bash",
    args: { command: "echo hi" },
    partialResult: { content: [{ type: "text", text: "hi\n" }] },
  });
  emit({
    type: "tool_execution_end",
    toolCallId: "call-1",
    toolName: "bash",
    result: { content: [{ type: "text", text: "hi\n" }], details: {} },
    isError: false,
    durationMs: 3,
  });
  return [toolCall];
}

function runSlow(promptText: string): void {
  beginTurn(promptText, []);
  emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
  const chunks = ["s", "l", "o", "w", " ", "r", "e", "s", "p", "o", "n", "s", "e"];
  let index = 0;
  let aborted = false;
  const timer = setInterval(() => {
    if (aborted || !activeRun) {
      clearInterval(timer);
      return;
    }
    if (index >= chunks.length) {
      clearInterval(timer);
      emit({
        type: "message_update",
        usage: USAGE,
        assistantMessageEvent: { type: "text_end", contentIndex: 0, content: chunks.join("") },
      });
      finish(chunks.join(""));
      return;
    }
    textEvent(chunks[index++]);
  }, 160);
  activeRun = {
    aborted: false,
    finishAborted: () => {
      aborted = true;
      clearInterval(timer);
    },
  };
}

function runAsk(promptText: string): void {
  beginTurn(promptText, []);
  const id = `dialog-${++dialogCounter}`;
  emit({
    type: "extension_ui_request",
    id,
    method: "confirm",
    title: "Continue?",
    message: "The fake pi wants confirmation.",
  });
  activeRun = {
    aborted: false,
    finishAborted: () => {},
  };
  dialogWaiters.set(id, (response) => {
    dialogWaiters.delete(id);
    if (!activeRun) return;
    const confirmed = response.confirmed === true;
    const cancelled = response.cancelled === true;
    const text = cancelled ? "cancelled" : confirmed ? "confirmed" : "declined";
    textEvent(text);
    finish(text);
  });
}

function runAskTimeout(promptText: string): void {
  beginTurn(promptText, []);
  const id = `dialog-timeout-${++dialogCounter}`;
  // pi auto-resolves a dialog carrying `timeout`; the fake does the same after a short grace.
  emit({
    type: "extension_ui_request",
    id,
    method: "confirm",
    title: "Continue?",
    message: "The fake pi will answer itself.",
    timeout: 300,
  });
  activeRun = { aborted: false, finishAborted: () => {} };
  const timer = setTimeout(() => {
    if (!activeRun) return;
    dialogWaiters.delete(id);
    textEvent("timed out");
    finish("timed out");
  }, 350);
  dialogWaiters.set(id, (response) => {
    dialogWaiters.delete(id);
    clearTimeout(timer);
    if (!activeRun) return;
    const confirmed = response.confirmed === true;
    const cancelled = response.cancelled === true;
    const text = cancelled ? "cancelled" : confirmed ? "confirmed" : "declined";
    textEvent(text);
    finish(text);
  });
}

function handlePrompt(command: Record<string, unknown>): void {
  const id = typeof command.id === "string" ? command.id : undefined;
  const message = String(command.message ?? "");
  const kind = command.streamingBehavior;
  if (isStreaming && !kind) {
    respondError("prompt", "streaming", id);
    return;
  }
  if (message === "__fail__") {
    respondError("prompt", "intentional failure", id);
    return;
  }
  if (kind === "steer" || kind === "followUp") {
    respond("prompt", { disposition: "queued" }, id);
    emit({ type: "queue_update", steering: kind === "steer" ? [message] : [], followUp: kind === "followUp" ? [message] : [] });
    return;
  }

  respond("prompt", { disposition: "started" }, id);
  const images = Array.isArray(command.images) ? (command.images as Array<Record<string, unknown>>) : [];

  if (message === "__ask__") {
    runAsk(message);
    return;
  }
  if (message === "__ask_timeout__") {
    runAskTimeout(message);
    return;
  }
  if (message === "__slow__") {
    runSlow(message);
    return;
  }

  if (message.startsWith("/")) {
    // Skill / prompt-template / extension-command expansion passthrough.
    beginTurn(message, images);
    emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
    textEvent(`expanded ${message}`);
    finish(`expanded ${message}`);
    return;
  }

  beginTurn(message, images);
  if (message === "__tool__") {
    emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
    textEvent("tool run");
    emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "text_end", contentIndex: 0, content: "tool run" } });
    finish("tool run", emitToolEvents());
    return;
  }
  runTail(message);
}

/** Finish a normal turn that already emitted the user message. */
function runTail(promptText: string): void {
  emit({
    type: "message_update",
    usage: USAGE,
    assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
  });
  emit({
    type: "message_update",
    usage: USAGE,
    assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "considering the request" },
  });
  emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "text_start", contentIndex: 0 } });
  const text = promptText.includes("pong") ? "pong" : `echo: ${promptText}`;
  const parts = text.length > 4 ? [text.slice(0, 4), text.slice(4)] : [text];
  for (const part of parts) textEvent(part);
  emit({ type: "message_update", usage: USAGE, assistantMessageEvent: { type: "text_end", contentIndex: 0, content: text } });
  finish(text);
}

function handleLine(text: string): void {
  let command: Record<string, unknown>;
  try {
    command = JSON.parse(text);
  } catch {
    respondError("parse", "invalid json");
    return;
  }
  const type = String(command.type ?? "");
  const id = typeof command.id === "string" ? command.id : undefined;

  switch (type) {
    case "get_state":
      respond(
        "get_state",
        {
          model: currentModel,
          thinkingLevel,
          isStreaming,
          isCompacting: false,
          steeringMode: "one-at-a-time",
          followUpMode: "one-at-a-time",
          sessionFile,
          sessionId,
          sessionName,
          autoCompactionEnabled,
          messageCount: messages.length,
          pendingMessageCount: 0,
        },
        id,
      );
      return;
    case "get_messages":
      if (!bootstrapEventSent && process.env.FAKE_PI_BOOTSTRAP_EVENT === "1") {
        // Emit an event between bootstrap's snapshot and its read, to prove lastSeq is snapshotted first.
        bootstrapEventSent = true;
        emit({ type: "log", level: "info", message: "bootstrap-race" });
      }
      respond("get_messages", { messages }, id);
      return;
    case "get_commands":
      respond("get_commands", { commands: COMMANDS }, id);
      return;
    case "get_available_models":
      respond("get_available_models", { models: MODELS }, id);
      return;
    case "get_available_thinking_levels":
      respond("get_available_thinking_levels", { levels: ["off", "minimal", "low", "medium", "high"] }, id);
      return;
    case "get_session_stats":
      respond(
        "get_session_stats",
        {
          sessionFile,
          sessionId,
          userMessages: messages.filter((m) => m.role === "user").length,
          assistantMessages: messages.filter((m) => m.role === "assistant").length,
          toolCalls: 0,
          toolResults: 0,
          totalMessages: messages.length,
          tokens: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15 },
          cost: 0,
          contextUsage: { tokens: 15, contextWindow: currentModel.contextWindow, percent: 1 },
        },
        id,
      );
      return;
    case "set_model": {
      const provider = String(command.provider ?? "");
      const modelId = String(command.modelId ?? "");
      const found = MODELS.find((model) => model.provider === provider && model.id === modelId);
      if (!found) {
        respondError("set_model", `Model not found: ${provider}/${modelId}`, id);
        return;
      }
      currentModel = found;
      respond("set_model", currentModel, id);
      return;
    }
    case "set_thinking_level":
      thinkingLevel = String(command.level ?? thinkingLevel);
      emit({ type: "thinking_level_changed", level: thinkingLevel });
      respond("set_thinking_level", undefined, id);
      return;
    case "prompt":
      handlePrompt(command);
      return;
    case "abort":
      abortRun();
      respond("abort", undefined, id);
      return;
    case "bash": {
      const shellCommand = String(command.command ?? "");
      emit({ type: "bash_execution_update", id, delta: `${shellCommand}\n` });
      respond(
        "bash",
        { output: `ran: ${shellCommand}\n`, exitCode: 0, cancelled: false, truncated: false },
        id,
      );
      return;
    }
    case "switch_session": {
      const path = String(command.sessionPath ?? "");
      if (!path) {
        respondError("switch_session", "sessionPath is required", id);
        return;
      }
      sessionFile = path;
      sessionId = "fake-session-switched";
      messages = [];
      respond("switch_session", { cancelled: false }, id);
      return;
    }
    case "new_session": {
      if (!newSessionCancelled && process.env.FAKE_PI_CANCEL_NEW_SESSION === "1") {
        // A session_before_switch handler can veto the first new_session; the second goes through.
        newSessionCancelled = true;
        respond("new_session", { cancelled: true }, id);
        return;
      }
      sessionId = `fake-session-${Date.now()}`;
      sessionFile = join(sessionDir, `2026-01-02T00-00-00-000Z_${sessionId}.jsonl`);
      messages = [];
      entryCounter = 0;
      writeSessionHeader();
      respond("new_session", { cancelled: false }, id);
      return;
    }
    case "set_auto_compaction":
      autoCompactionEnabled = command.enabled === true;
      respond("set_auto_compaction", undefined, id);
      return;
    case "set_session_name":
      sessionName = String(command.name ?? sessionName);
      emit({ type: "session_info_changed", name: sessionName });
      respond("set_session_name", undefined, id);
      return;
    case "compact":
      respond(
        "compact",
        {
          summary: "fake summary",
          firstKeptEntryId: "e1",
          tokensBefore: 15,
          estimatedTokensAfter: 5,
        },
        id,
      );
      return;
    case "get_last_assistant_text": {
      const last = [...messages].reverse().find((message) => message.role === "assistant");
      const content = last?.content;
      let text: string | null = null;
      if (typeof content === "string") text = content;
      else if (Array.isArray(content)) {
        text = content
          .filter((block: any) => block?.type === "text")
          .map((block: any) => block.text)
          .join("") || null;
      }
      respond("get_last_assistant_text", { text }, id);
      return;
    }
    case "extension_ui_response": {
      const dialogId = String(command.id ?? "");
      const waiter = dialogWaiters.get(dialogId);
      if (waiter) waiter(command);
      return;
    }
    default:
      respondError(type || "unknown", `unsupported command: ${type}`, id);
  }
}

let buffer: Uint8Array = new Uint8Array(0);
const decoder = new TextDecoder();

async function main(): Promise<void> {
  for await (const chunk of Bun.stdin.stream()) {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const index = buffer.indexOf(10);
      if (index < 0) break;
      let line = buffer.subarray(0, index);
      buffer = buffer.subarray(index + 1);
      if (line.length > 0 && line[line.length - 1] === 13) line = line.subarray(0, line.length - 1);
      if (line.length === 0) continue;
      handleLine(decoder.decode(line));
    }
  }
}

void main();
