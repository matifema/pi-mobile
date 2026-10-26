import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

export interface DirEntry {
  name: string;
  path: string;
}

const LIMIT = 400;

/**
 * Subdirectories of `dir`, for the phone's folder picker. Dot-directories are skipped unless
 * `all` is set, symlinks to directories are followed, and the list is capped so a phone never
 * has to render a pathological directory (`/usr/lib`) in full.
 */
export async function listDirectories(dir: string, all: boolean): Promise<{ dirs: DirEntry[]; truncated: boolean }> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return { dirs: [], truncated: false };
  }
  const dirs: DirEntry[] = [];
  for (const entry of entries) {
    if (!all && entry.name.startsWith(".")) continue;
    let isDirectory = entry.isDirectory();
    if (!isDirectory && entry.isSymbolicLink()) {
      try {
        isDirectory = (await stat(join(dir, entry.name))).isDirectory();
      } catch {
        isDirectory = false;
      }
    }
    if (isDirectory) dirs.push({ name: entry.name, path: join(dir, entry.name) });
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  return { dirs: dirs.slice(0, LIMIT), truncated: dirs.length > LIMIT };
}
