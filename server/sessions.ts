import { readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

export interface SessionEntry {
  path: string;
  name: string;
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

const READ_LIMIT = 2 * 1024 * 1024;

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

/**
 * Read the head of a session file: `cwd` from the header line, plus the display name (last
 * `session_info` entry, else the first user message, else the file stem).
 */
async function readSessionHead(filePath: string): Promise<{ name: string; cwd: string }> {
  const fallback = { name: basename(filePath, ".jsonl"), cwd: "" };
  let text: string;
  try {
    // Only the head is needed (session name and first user message), and listSessions runs
    // this for every file; reading multi-MB transcripts whole made the sheet slow.
    text = await Bun.file(filePath).slice(0, READ_LIMIT).text();
  } catch {
    return fallback;
  }
  let name = "";
  let cwd = "";
  let firstUser = "";
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type === "session" && typeof entry.cwd === "string" && !cwd) {
      cwd = entry.cwd;
    } else if (entry?.type === "session_info" && typeof entry.name === "string" && entry.name.trim()) {
      name = entry.name.trim();
    } else if (!firstUser && entry?.type === "message" && entry?.message?.role === "user") {
      const candidate = textFromContent(entry.message.content).replace(/\s+/g, " ").trim();
      if (candidate) firstUser = candidate.slice(0, 80);
    }
  }
  return { name: name || firstUser || fallback.name, cwd };
}

/** The cwd a session was recorded with, or "" when the header is missing. */
export async function readSessionCwd(filePath: string): Promise<string> {
  return (await readSessionHead(filePath)).cwd;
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
      const head = await readSessionHead(filePath);
      sessions.push({
        path: filePath,
        name: head.name,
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
