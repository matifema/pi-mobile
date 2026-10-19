import { readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

export interface SessionEntry {
  path: string;
  name: string;
  mtime: number;
  size: number;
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

/** Read the display name: last `session_info` entry, else the first user message, else the file stem. */
async function readSessionName(filePath: string): Promise<string> {
  let text: string;
  try {
    // Only the head is needed (session name and first user message), and listSessions runs
    // this for every file; reading multi-MB transcripts whole made the sheet slow.
    text = await Bun.file(filePath).slice(0, READ_LIMIT).text();
  } catch {
    return basename(filePath, ".jsonl");
  }
  let name = "";
  let firstUser = "";
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type === "session_info" && typeof entry.name === "string" && entry.name.trim()) {
      name = entry.name.trim();
    } else if (!firstUser && entry?.type === "message" && entry?.message?.role === "user") {
      const candidate = textFromContent(entry.message.content).replace(/\s+/g, " ").trim();
      if (candidate) firstUser = candidate.slice(0, 80);
    }
  }
  return name || firstUser || basename(filePath, ".jsonl");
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
      sessions.push({
        path: filePath,
        name: await readSessionName(filePath),
        mtime: info.mtimeMs,
        size: info.size,
      });
    } catch {
      // vanished between readdir and stat
    }
  }
  sessions.sort((a, b) => b.mtime - a.mtime);
  return sessions;
}
