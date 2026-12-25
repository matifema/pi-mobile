import { mkdir, open, readdir, stat, unlink, type FileHandle } from "node:fs/promises";
import { extname, join } from "node:path";

export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const MAX_NAME_BYTES = 180;

export class UploadTooLarge extends Error {}

/** A plain file name: no folders, spaces, shell characters, leading dots or dashes. */
export function safeUploadName(raw: string): string {
  const last = raw.split(/[\\/]/).pop() ?? "";
  const clean = last
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "_")
    .replace(/^[._-]+/, "");
  const extension = extname(clean).slice(0, 20);
  let stem = extension ? clean.slice(0, -extname(clean).length) : clean;
  while (Buffer.byteLength(stem + extension) > MAX_NAME_BYTES) stem = [...stem].slice(0, -1).join("");
  return stem + extension || "file";
}

/** Create a new file, adding -2, -3… instead of ever replacing an earlier upload. */
async function createUnique(dir: string, name: string): Promise<{ handle: FileHandle; path: string; name: string }> {
  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${stem}-${n}${extension}`;
    const path = join(dir, candidate);
    try {
      return { handle: await open(path, "wx", 0o600), path, name: candidate };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || n >= 10_000) throw error;
    }
  }
}

/** Stream a request body to disk; a failed or cancelled upload leaves nothing behind. */
export async function saveUpload(
  body: ReadableStream<Uint8Array> | null,
  rawName: string,
  dir: string,
): Promise<{ path: string; name: string; size: number }> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const { handle, path, name } = await createUnique(dir, safeUploadName(rawName));
  let size = 0;
  try {
    if (body) {
      for await (const chunk of body) {
        size += chunk.byteLength;
        if (size > MAX_UPLOAD_BYTES) throw new UploadTooLarge();
        await handle.writeFile(chunk);
      }
    }
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
  return { path, name, size };
}

async function uploadedFiles(dir: string): Promise<Array<{ path: string; size: number }>> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: Array<{ path: string; size: number }> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(dir, entry.name);
    const info = await stat(path).catch(() => null);
    if (info) files.push({ path, size: info.size });
  }
  return files;
}

export async function uploadUsage(dir: string): Promise<{ count: number; bytes: number }> {
  const files = await uploadedFiles(dir);
  return { count: files.length, bytes: files.reduce((total, file) => total + file.size, 0) };
}

/** Delete the uploaded files themselves; anything else someone put in the folder stays. */
export async function clearUploads(dir: string): Promise<number> {
  const files = await uploadedFiles(dir);
  for (const file of files) await unlink(file.path);
  return files.length;
}
