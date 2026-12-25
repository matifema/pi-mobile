import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readdir, realpath, rename, stat, utimes } from "node:fs/promises";
import { basename, join, sep } from "node:path";

export interface SessionEntry {
  path: string;
  /** "" while the chat has neither a name nor a message. */
  name: string;
  /** The last thing said, on one line. */
  preview: string;
  mtime: number;
  size: number;
  /** cwd recorded in the session header; "" when the file has no header yet. */
  cwd: string;
}

/** One workspace's chats. `cwd` is what pi ran in; `dir` is where the .jsonl files live. */
export interface SessionFolder {
  cwd: string;
  dir: string;
  sessions: SessionEntry[];
}

/** pi replaces the leading separator and `/`, `\\`, `:` with `-`. */
export function slugifyCwd(cwd: string): string {
  const stripped = cwd.replace(/^[/\\]+/, "");
  const slug = stripped.replace(/[/\\:]+/g, "-");
  return slug || "root";
}

export function defaultSessionDir(home: string, cwd: string): string {
  return join(home, ".pi-mobile", "sessions", slugifyCwd(cwd));
}

const HEAD_BYTES = 2 * 1024 * 1024;
const TAIL_BYTES = 256 * 1024;

/** pi-mobile used to name every chat "mobile"; a name they all share says nothing. */
export function realSessionName(name: unknown): string {
  const clean = typeof name === "string" ? name.trim() : "";
  return clean === "mobile" ? "" : clean;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((block) => block && typeof block === "object" && (block as any).type === "text")
      .map((block) => String((block as any).text ?? ""))
      .join(" ");
  }
  return "";
}

/** One readable line from a message: no Markdown marks, upload paths as file names. */
export function plainLine(content: unknown, max: number): string {
  const text = textFromContent(content)
    // Older chats wake pi with this after a worker finishes; nobody typed it.
    .replace(/^\s*Inspect subagent updates above\.[\s\S]*$/, "")
    // pi expands /skill:name into the whole skill file.
    .replace(/<skill name="([^"]*)"[\s\S]*?<\/skill>/g, "/$1 ")
    .replace(/(?:^|\n\n)Uploaded files:((?:\n- \/[^\n]+)+)\s*$/, (_, list: string) =>
      ` ${list.split("\n- ").slice(1).map((path) => basename(path)).join(", ")}`,
    )
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

interface SessionSummary {
  name: string;
  cwd: string;
  preview: string;
}

function parseLines(text: string): any[] {
  const entries: any[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // a line cut off by the read limit, or still being written
    }
  }
  return entries;
}

/**
 * `cwd` from the header line; the name from the last `session_info` entry, else the first user
 * message; the preview from the last message with text. Only the head and the tail are read:
 * transcripts reach tens of MB.
 */
async function readSummary(filePath: string, size: number): Promise<SessionSummary> {
  const file = Bun.file(filePath);
  const head = parseLines(await file.slice(0, HEAD_BYTES).text());
  const tail = size > HEAD_BYTES ? parseLines(await file.slice(Math.max(HEAD_BYTES, size - TAIL_BYTES)).text()) : [];
  let name = "";
  let cwd = "";
  let firstUser = "";
  let preview = "";
  for (const entry of [...head, ...tail]) {
    if (entry?.type === "session" && typeof entry.cwd === "string" && !cwd) cwd = entry.cwd;
    else if (entry?.type === "session_info") name = realSessionName(entry.name);
    else if (entry?.type === "message") {
      const role = entry.message?.role;
      if (role !== "user" && role !== "assistant") continue;
      const line = plainLine(entry.message.content, 160);
      if (!line) continue;
      if (role === "user" && !firstUser) firstUser = line;
      preview = role === "user" ? `You: ${line}` : line;
    }
  }
  if (firstUser.length > 80) firstUser = `${firstUser.slice(0, 79).trimEnd()}…`;
  return { name: name || firstUser, cwd, preview };
}

const summaries = new Map<string, SessionSummary & { mtime: number; size: number }>();

/** Cached until the file changes, so opening the chat list does not re-read every transcript. */
async function sessionSummary(filePath: string, mtime: number, size: number): Promise<SessionSummary> {
  const known = summaries.get(filePath);
  if (known && known.mtime === mtime && known.size === size) return known;
  const summary = await readSummary(filePath, size);
  summaries.set(filePath, { ...summary, mtime, size });
  return summary;
}

/** The cwd a session was recorded with, or "" when the header is missing. */
export async function readSessionCwd(filePath: string): Promise<string> {
  try {
    const info = await stat(filePath);
    return (await sessionSummary(filePath, info.mtimeMs, info.size)).cwd;
  } catch {
    return "";
  }
}

/** The real path of a chat inside `root`, or null for anything else on this computer. */
export async function sessionFileIn(root: string, filePath: string): Promise<string | null> {
  try {
    const [realRoot, real] = await Promise.all([realpath(root), realpath(filePath)]);
    if (!real.startsWith(realRoot + sep) || !real.endsWith(".jsonl")) return null;
    return (await stat(real)).isFile() ? real : null;
  } catch {
    return null;
  }
}

/** Rename a chat pi does not have open, by appending the entry pi itself writes for a rename. */
export async function renameSessionFile(filePath: string, name: string): Promise<void> {
  const info = await stat(filePath);
  const tail = await Bun.file(filePath).slice(Math.max(0, info.size - 8 * 1024 * 1024)).text();
  const last = parseLines(tail).at(-1);
  if (!last || typeof last.id !== "string") throw new Error("this chat's file could not be read");
  const entry = {
    type: "session_info",
    id: randomBytes(4).toString("hex"),
    parentId: last.type === "session" ? null : last.id,
    timestamp: new Date().toISOString(),
    name,
  };
  await appendFile(filePath, `${tail.endsWith("\n") ? "" : "\n"}${JSON.stringify(entry)}\n`);
  // A new name is not new activity: keep the chat where it is in the list.
  await utimes(filePath, info.atime, info.mtime);
}

/** Move a chat out of the list. Nothing is erased, so a wrong tap can be undone by hand. */
export async function setAsideSession(filePath: string, dir: string): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let target = join(dir, basename(filePath));
  for (let n = 2; existsSync(target); n++) target = join(dir, `${basename(filePath, ".jsonl")}-${n}.jsonl`);
  await rename(filePath, target);
  summaries.delete(filePath);
  return target;
}

export async function listSessions(dir: string): Promise<SessionEntry[]> {
  if (!existsSync(dir)) return [];
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const sessions: SessionEntry[] = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const filePath = join(dir, name);
    try {
      const info = await stat(filePath);
      if (!info.isFile()) continue;
      const head = await sessionSummary(filePath, info.mtimeMs, info.size);
      sessions.push({
        path: filePath,
        name: head.name,
        preview: head.preview,
        mtime: info.mtimeMs,
        size: info.size,
        cwd: head.cwd,
      });
    } catch {
      // vanished between readdir and stat
    }
  }
  sessions.sort((a, b) => b.mtime - a.mtime);
  return sessions;
}

/**
 * Every chat the phone ever made, grouped by the folder pi ran in. The session directory is
 * per-cwd, so the grouping is really "one folder per directory", with the cwd read from each
 * session header (the slug in the directory name is lossy).
 */
export async function listSessionFolders(
  root: string,
  activeDir: string,
  activeCwd: string,
): Promise<SessionFolder[]> {
  let dirs: string[] = [];
  try {
    const entries = await readdir(root, { withFileTypes: true });
    dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name));
  } catch {
    dirs = [];
  }
  if (!dirs.includes(activeDir)) dirs.push(activeDir);

  const byCwd = new Map<string, SessionFolder>();
  for (const dir of dirs) {
    for (const session of await listSessions(dir)) {
      const key = session.cwd || dir;
      let folder = byCwd.get(key);
      if (!folder) {
        folder = { cwd: session.cwd, dir, sessions: [] };
        byCwd.set(key, folder);
      }
      folder.sessions.push(session);
    }
  }

  const folders = [...byCwd.values()];
  const newest = (folder: SessionFolder) => folder.sessions[0]?.mtime ?? 0;
  const rank = (folder: SessionFolder) => (folder.cwd === activeCwd ? 0 : 1);
  folders.sort((a, b) => rank(a) - rank(b) || newest(b) - newest(a));
  return folders;
}
