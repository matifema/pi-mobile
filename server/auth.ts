import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const COOKIE_NAME = "pm_session";
const COOKIE_MAX_AGE = 2592000; // 30 days
const HMAC_LABEL = "pm_session";

function defaultHome(): string {
  return process.env.PI_MOBILE_HOME || process.env.HOME || ".";
}

function hmacHex(token: string): string {
  return createHmac("sha256", token).update(HMAC_LABEL).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      // A malformed percent escape means the cookie is not ours; treat it as absent.
    }
  }
  return cookies;
}

export class Auth {
  readonly home: string;
  readonly tokenPath: string;
  readonly token: string;
  private readonly cookieValue: string;

  constructor(home = defaultHome()) {
    this.home = home;
    this.tokenPath = join(home, ".pi-mobile", "token");
    this.token = loadOrCreateToken(this.tokenPath);
    this.cookieValue = hmacHex(this.token);
  }

  isToken(candidate: unknown): boolean {
    return typeof candidate === "string" && candidate.length > 0 && safeEqual(candidate, this.token);
  }

  isCookie(candidate: string | undefined): boolean {
    return typeof candidate === "string" && candidate.length > 0 && safeEqual(candidate, this.cookieValue);
  }

  isAuthenticated(req: Request): boolean {
    return this.isCookie(parseCookies(req.headers.get("cookie"))[COOKIE_NAME]);
  }

  cookieHeader(req: Request, signedIn = true): string {
    const secure = req.headers.get("x-forwarded-proto") === "https";
    const attributes = [
      `${COOKIE_NAME}=${signedIn ? this.cookieValue : ""}`,
      "HttpOnly",
      "SameSite=Strict",
      "Path=/",
      `Max-Age=${signedIn ? COOKIE_MAX_AGE : 0}`,
    ];
    if (secure) attributes.push("Secure");
    return attributes.join("; ");
  }
}

export function loadOrCreateToken(path: string): string {
  if (existsSync(path)) {
    const existing = readFileSync(path, "utf8").trim();
    if (existing.length > 0) {
      try {
        chmodSync(path, 0o600);
      } catch {
        // another filesystem may not support chmod
      }
      return existing;
    }
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString("hex");
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // best effort
  }
  return token;
}
