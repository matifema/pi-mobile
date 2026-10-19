import { resolve, sep } from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

export function defaultWebRoot(): string {
  return process.env.PI_MOBILE_WEB_DIR || resolve(import.meta.dir, "..", "web");
}

function mimeFor(path: string): string {
  const index = path.lastIndexOf(".");
  if (index < 0) return "application/octet-stream";
  return MIME[path.slice(index).toLowerCase()] ?? "application/octet-stream";
}

function headersFor(path: string): Record<string, string> {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const headers: Record<string, string> = {
    "content-type": mimeFor(path),
  };
  if (name === "sw.js") {
    headers["cache-control"] = "no-store";
  } else {
    headers["cache-control"] = "no-cache";
  }
  return headers;
}

/**
 * Resolve a URL path inside `root` and return a Response, or null to let the caller 404.
 * Missing files fall back to index.html for navigation requests (no extension).
 */
export async function serveStatic(req: Request, url: URL, root = defaultWebRoot()): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return new Response("bad path", { status: 400 });
  }
  if (pathname.includes("\0")) return new Response("bad path", { status: 400 });

  const relative = pathname.replace(/^\/+/, "");
  const rootResolved = resolve(root);
  let target = resolve(rootResolved, relative || "index.html");
  if (!target.startsWith(rootResolved + sep) && target !== rootResolved) {
    return new Response("forbidden", { status: 403 });
  }
  if (pathname.endsWith("/")) target = resolve(target, "index.html");

  let file = Bun.file(target);
  if (!(await file.exists()) || (await file.stat()).isDirectory()) {
    if (!relative.includes(".")) {
      target = resolve(rootResolved, "index.html");
      file = Bun.file(target);
      if (!(await file.exists())) return null;
    } else {
      return null;
    }
  }

  const headers = headersFor(target);
  if (req.method === "HEAD") return new Response(null, { headers });
  return new Response(file, { headers });
}
