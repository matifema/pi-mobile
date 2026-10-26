# pi-mobile — frozen contract

A PWA that drives a real `pi` process in RPC mode over Tailscale. Phone gets: streaming chat,
images, skills/prompt-templates/extension commands, model + thinking control, session switching,
and extension dialogs (ask_user_question, confirms).

**Everything in this file is frozen.** Implement against it; do not invent alternative endpoint
names, field names, or event shapes. If something is genuinely impossible, write it in
`NOTES-<agent>.md` and implement the closest thing.

## Runtime

- Bun (`/home/matifema/.bun/bin/bun`), **zero runtime dependencies**. No bundler, no build step.
- `bun server/index.ts` serves static `web/` and the API on `127.0.0.1:8787` (env `PORT`).
- Bind `127.0.0.1` only. Tailscale (`tailscale serve`) terminates TLS. Never bind `0.0.0.0` by default.
- The server spawns **one** `pi --mode rpc` child at a time (env `PI_BIN`, default `pi`;
  `PI_BIN_ARGS` is an optional space-separated extra argv appended after the built-in args,
  used by tests to run `bun test/fake-pi.ts`).

## File ownership (no two agents write the same file)

| Path | Owner |
|---|---|
| `server/index.ts`, `server/rpc.ts`, `server/session.ts`, `server/auth.ts`, `server/static.ts`, `server/sessions.ts` | server agent |
| `test/fake-pi.ts`, `test/e2e.ts` | server agent |
| `web/*` (index.html, app.js, styles.css, markdown.js, manifest.webmanifest, sw.js, icons/*) | web agent |
| `ops/*`, `README.md` | ops agent |

`SPEC.md`, `package.json`, `.gitignore` are written by the orchestrator and are **read-only** to agents.

## Auth

1. On boot, read `~/.pi-mobile/token`; if absent generate 32 random bytes hex and write `0600`.
2. All `/api/*` routes require the session cookie `pm_session` whose value is
   `HMAC-SHA256(token, "pm_session")` hex (so the raw token is never the cookie).
3. `POST /api/login {token}` → 200 `{ok:true}` + `Set-Cookie: pm_session=...; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`
   (add `Secure` when `X-Forwarded-Proto: https`). 401 on wrong token.
4. `GET /api/login?token=<token>` → same cookie, then `302 /`. This is the URL printed at startup.
5. `GET /healthz` → `{ok:true, version, piRunning:boolean}` without auth.
6. Static files are public (they contain no secrets). Unknown `/api/*` → 404 JSON.

## HTTP API

All JSON, `POST` bodies are `application/json`. Errors: `{error: string}` with 400/401/409/500.
All success bodies include `ok: true` unless stated otherwise.

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | `/api/login` | `{token}` | set-cookie, `{ok:true}` |
| GET | `/api/bootstrap` | – | see below |
| POST | `/api/prompt` | `{message:string, images?:[{data,mimeType}], behavior?:"steer"\|"followUp"}` | `{ok:true, disposition}` |
| POST | `/api/abort` | – | `{ok:true}` |
| POST | `/api/dialog` | `{id, value?, confirmed?, cancelled?}` | `{ok:true}` |
| POST | `/api/model` | `{provider, modelId}` | `{ok:true, model}` |
| POST | `/api/thinking` | `{level}` | `{ok:true, level}` |
| POST | `/api/compact` | `{instructions?}` | `{ok:true}` |
| POST | `/api/new-session` | `{name?}` | `{ok:true}` |
| POST | `/api/switch-session` | `{path}` | `{ok:true}` |
| POST | `/api/open-session` | `{path}` | `{ok:true, restarted, cwd}` (restarts the child in the session's own cwd first) |
| POST | `/api/workspace` | `{cwd}` | `{ok:true, cwd, changed}` (restarts the pi child) |
| GET | `/api/dirs` | `?path=&all=1` | `{ok:true, path, parent, home, dirs:[{name,path}], truncated}` |
| POST | `/api/bash` | `{command}` | `{ok:true, output, exitCode, cancelled, truncated?}` |
| GET | `/api/sessions` | – | `{ok:true, cwd, sessions:[{path,name,mtime,size,cwd}], folders:[{cwd,dir,sessions}]}` |
| GET | `/api/events` | SSE, `Last-Event-ID` supported | see SSE |

### `GET /api/bootstrap`

```json
{
  "ok": true,
  "state": { "model": {...}, "thinkingLevel": "medium", "isStreaming": false, "sessionName": "x",
             "sessionFile": "/path", "sessionId": "abc", "messageCount": 12, "pendingMessageCount": 0 },
  "stats": { "tokens": {...}, "cost": 0.42, "contextUsage": {"tokens": 60000, "contextWindow": 200000, "percent": 30} },
  "messages": [ ...AgentMessage... ],
  "commands": [ {"name":"skill:pptx","description":"...","source":"skill"} ],
  "models": [ {"provider":"deepseek","id":"deepseek-chat","name":"DeepSeek Chat","contextWindow":64000} ],
  "thinkingLevels": ["off","minimal","low","medium","high"],
  "queue": {"steering": [], "followUp": [] },
  "dialogs": [ {"id":"uuid","method":"confirm","title":"...","message":"..."} ],
  "workspace": "/home/matifema",
  "lastSeq": 128,
  "version": "1.0.0"
}
```

`messages` are the raw `AgentMessage` values from `get_messages`. `commands` are raw `get_commands`
entries filtered to `source` in `extension|prompt|skill`. If pi is starting or a request fails,
degrade: return `ok:true` with best-effort fields, never 500 on bootstrap.

### SSE `GET /api/events`

```
id: 129
event: pi
data: {"seq":129,"at":1733234401000,"type":"message_update", ...raw pi record...}
```

- `type` is the raw pi record `type` for RPC records; server-synthesized records use
  `type:"resync"` (`{}`), `type:"dialog"` (`{request}`), `type:"dialog_resolved"` (`{id}`),
  `type:"status"` (`{piRunning, workspace, streaming}`), `type:"log"` (`{level,message}`),
  `type:"spawn"` (`{ok, error?}`).
- Keep a ring buffer of the last 2000 envelopes with monotonic `seq`.
- With `Last-Event-ID: N` replay `N+1..`; if `N < oldestSeq-1` send one `resync` record and stop replay.
- Without `Last-Event-ID` replay from the oldest retained envelope (bounded to 200).
- Heartbeat comment line `: ping` every 25s. Send `retry: 3000` once at stream start.
- Multiple SSE clients allowed. Slow clients must not block pi stdout: fan out through an
  in-memory queue per client, drop oldest on overflow, then close with a `resync` hint on reconnect.

### Semantics

- `/api/prompt` when `state.isStreaming` and no `behavior` → **409** `{error:"streaming"}`.
  The UI then asks steer vs follow-up.
- `/api/prompt` must map `images` through unchanged to the RPC `prompt` command.
- Extension commands (`/mycommand`) execute even while streaming — pass through without behavior.
- Any RPC `success:false` maps to 400 with `error` = RPC `error` string.
- After `/api/dialog`, also emit a `dialog_resolved` SSE record and drop it from `dialogs`.

## pi child management

```
spawn(PI_BIN, ["--mode","rpc",
  "--session-dir", sessionDir,
  "--name", name,
  ...(approve ? ["--approve"] : []),
  ...(extraArgs)])
cwd: workspace
```

- Default `sessionDir = ~/.pi/agent/sessions/--<cwd transformed>--` **plus** a `--session-dir` of
  `~/.pi-mobile/sessions/<slug-of-cwd>` so phone sessions never pollute TUI sessions.
  Document this in README; use `PI_MOBILE_SESSION_DIR` to override.
- Default workspace: `PI_MOBILE_CWD` or `process.env.HOME`.
- `PI_MOBILE_APPROVE=1` adds `--approve` (trust project-local extensions/skills). Default off.
- Read stdout as bytes, split on `\n` only, strip `\r`. Never use `readline`.
- stderr → server log ring buffer (`type:"log"`, level error/warn) + console.
- Restart with backoff on unexpected exit (1s, 2s, 4s, capped 30s), emit `spawn` records.
  On restart, re-run bootstrap state (`get_state`, `get_commands`, `get_messages`) and emit
  `resync` so clients refetch.
- Graceful shutdown on SIGINT/SIGTERM: send `abort`, close stdin, SIGTERM after 3s.
- Request correlation: every command gets a UUID `id`; responses matched by `id` with a 30s timeout
  (except `bash`, 10 min). Stdout records without `id` are events.
- `extension_ui_request` records with method `select|confirm|input|editor` go into `dialogs` and are
  emitted as `type:"dialog"`. `notify|setStatus|setWidget|setTitle|set_editor_text` are events only.
- Images: accept `data` base64 or a `data:` URL; strip the prefix; cap total payload at 12 MB → 413.

## Design system (web)

Mood: **quiet terminal** — ink-dark, hairline structure, one warm accent, monospace only for meta
and code. Not a chat toy, not a dashboard. It must look deliberate at 390×844 and at 1280×800.

```css
--bg:#0a0b0d; --bg-elev:#121417; --bg-elev-2:#181b1f;
--line:rgba(255,255,255,.09); --line-strong:rgba(255,255,255,.16);
--fg:#e8e6e1; --fg-dim:#a8a49b; --fg-faint:#6f6b64;
--accent:#f2b544; --accent-ink:#1a1408;
--ok:#7fd1a8; --warn:#f2b544; --err:#f2756b; --info:#8ab4f8;
--radius:14px; --radius-sm:9px;
--font:"Inter var",system-ui,-apple-system,"Segoe UI",sans-serif;
--mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
```

- Light theme via `prefers-color-scheme: light` (paper `#f6f4ef`, ink `#16161a`, same accent darkened to `#a9741a`).
- Layout: sticky top bar (session name, model chip, context ring, status dot), scrolling transcript,
  sticky composer with safe-area padding. `env(safe-area-inset-bottom)`.
- Message bubbles: user = right-aligned, `--bg-elev-2`, no tail; assistant = full width, no bubble,
  just text on `--bg`, separated by 24px. That asymmetry is the point.
- User images render as 72×72 rounded thumbnails above the text; tap → fullscreen viewer.
- Assistant text: 16px/1.62, max 68ch, paragraph spacing `.7em`.
- Thinking: `<details>` with a one-line `thinking · 412 tok` summary in `--fg-faint`, italic body.
- Tool card: `--bg-elev`, 1px `--line`, header row with tool icon + `name` + one-line arg summary
  (`bash · bun test`, `edit · web/app.js`), status dot, duration; body collapsed after completion
  (expandable), auto-expanded while running, monospace output max-height 320px scroll.
  Error state: `--err` left border 2px.
- Code blocks: `--bg-elev`, mono 13px, copy button top-right, language label faint.
- Composer: auto-growing textarea (max 6 rows), attach button, send button = accent filled circle,
  stop button replaces send while streaming. Placeholder `Message pi…`.
- Command palette: typing `/` in composer opens a sheet above the composer listing commands grouped
  by source (Skills / Prompts / Extensions) with filtered fuzzy match; tapping inserts `/name `.
- Status bar under top bar: model name, thinking level, context %, cost, `streaming` pulsing dot.
- Dialogs: bottom sheet, accent border-top, large tap targets ≥44px, `confirm` = two buttons,
  `select` = option list, `input`/`editor` = textarea + submit. Never auto-dismiss.
- Toasts: bottom, above composer, max 3, 4s, `notifyType` maps to color.
- Motion: 180ms ease-out; respect `prefers-reduced-motion`.
- No external fonts/CDNs (offline tailnet). Use system stacks; embed nothing.
- Accessibility: focus-visible rings, `aria-live="polite"` transcript, labels on all icon buttons,
  ≥4.5:1 text contrast, no hover-only affordances.
- PWA: `manifest.webmanifest` (name "pi mobile", standalone, theme `#0a0b0d`, icons 192/512 + maskable),
  `sw.js` cache-first for static shell, network-only for `/api/*`, versioned cache name.
  Icons: generate simple SVG + PNG with a script or hand-write PNG bytes; no external downloads.

## Acceptance

1. `bun test test/e2e.ts` with `PI_BIN=/home/matifema/.bun/bin/bun` and
   `PI_BIN_ARGS="test/fake-pi.ts"` (fake pi speaking the RPC protocol) passes:
   login, bootstrap, prompt roundtrip with streamed deltas, image prompt (base64 intact),
   skill command expansion passthrough, `streamingBehavior` 409 + steer, dialog roundtrip,
   abort, SSE resume via `Last-Event-ID`, session list.
2. `bun server/index.ts` + real `pi --mode rpc` → `/api/bootstrap` returns a real model and commands.
3. Lighthouse-ish manual check: PWA installable (manifest + SW + https), no console errors,
   works at 390px width with no horizontal scroll.
4. `README.md` documents: install, token, `tailscale serve --bg 8787`, systemd user unit,
   security notes (tailnet-only, `--approve` risk, session dir isolation), troubleshooting.
