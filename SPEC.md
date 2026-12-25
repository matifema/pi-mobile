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
| `web/*` (index.html, app.js, styles.css, context.js, markdown.js, highlight.js, prefs.js, uploads.js, manifest.webmanifest, sw.js, icons/*) | web agent |
| `ops/*`, `README.md` | ops agent |

`SPEC.md`, `package.json`, `.gitignore` are written by the orchestrator and are **read-only** to agents.

## Auth

1. On boot, read `~/.pi-mobile/token`; if absent generate 32 random bytes hex and write `0600`.
2. All `/api/*` routes require the session cookie `pm_session` whose value is
   `HMAC-SHA256(token, "pm_session")` hex (so the raw token is never the cookie).
3. `POST /api/login {token}` → 200 `{ok:true}` + `Set-Cookie: pm_session=...; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`
   (add `Secure` when `X-Forwarded-Proto: https`). 401 on wrong token.
4. `GET /api/login?token=<token>` → same cookie, then `302 /`. This is the URL printed at startup.
5. `POST /api/logout` expires the cookie on that phone. The token itself does not change.
6. `GET /healthz` → `{ok:true, version, piRunning:boolean}` without auth.
7. Static files are public (they contain no secrets). Unknown `/api/*` → 404 JSON.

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
| POST | `/api/upload` | `?name=`, raw body ≤ 500 MB | `{ok:true, path, name, size}` (413 above the limit) |
| GET | `/api/dirs` | `?path=&all=1` | `{ok:true, path, parent, home, dirs:[{name,path}], truncated}` |
| POST | `/api/bash` | `{command}` | `{ok:true, output, exitCode, cancelled, truncated?}` |
| GET | `/api/sessions` | – | `{ok:true, cwd, sessions:[{path,name,preview,mtime,size,cwd}], folders:[{cwd,dir,sessions}]}` |
| POST | `/api/rename-session` | `{path, name}` | `{ok:true, name}` (keeps the chat's place in the list) |
| POST | `/api/delete-session` | `{path}` | `{ok:true, wasOpen}` (moves the file to `~/.pi-mobile/deleted-chats`; 409 while pi works in it) |
| POST | `/api/auto-compaction` | `{enabled}` | `{ok:true, enabled}` (pi saves this for the terminal too) |
| GET | `/api/storage` | – | `{ok:true, uploads:{count, bytes}}` |
| POST | `/api/clear-uploads` | – | `{ok:true, deleted}` (permanent) |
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
  ...(PI_MOBILE_NAME ? ["--name", PI_MOBILE_NAME] : []),
  ...(approve ? ["--approve"] : []),
  ...(extraArgs)])
cwd: workspace
```

- Default `sessionDir = ~/.pi/agent/sessions/--<cwd transformed>--` **plus** a `--session-dir` of
  `~/.pi-mobile/sessions/<slug-of-cwd>` so phone sessions never pollute TUI sessions.
  Document this in README; use `PI_MOBILE_SESSION_DIR` to override.
- A chat is titled by its own name, else by the first thing asked. Older chats all named "mobile"
  count as unnamed. Renaming and deleting only accept files inside pi-mobile's chat folders.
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

Built from pi's own mark: three square pieces in three colours, and each colour has one job.
Sentence case, no all-caps labels, monospace only for code, paths and command output. It must look
deliberate at 390×844 and at 1280×800. The tokens live at the top of `web/styles.css`; the values
are the ones pi.dev uses.

| Colour | Dark | Light | Job |
|---|---|---|---|
| Blue | `#4d9abf` | `#2a6581` | you, and anything you tap |
| Yellow | `#f1be58` | `#795805` (text) | pi is working |
| Coral | `#f08f88` | `#a42c2d` (text) | pi is asking, or something failed |

- Neutrals: `#111111` with `#f6f6f6` text; light is `#fcfcfc` with `#111111` text.
- Corners follow the mark: 6, 10, 14 and 20px. No pills.
- The mark is the status light: grey while offline or connecting, and at the end of the chat its
  pieces light in turn while pi works. Besides it, only the small "running" squares blink.
- Sheets close by dragging the title down, with the back gesture, or with the close button. Questions
  from pi ignore drag and back, so a stray gesture never answers them.
- Code uses pi.dev's code colours (`web/highlight.js`). Colouring must never change the text.
- Layout: one top bar (back to the chats, chat title with state or folder under it, context % and ring, new chat),
  scrolling transcript, composer with safe-area padding. An arrow above the composer returns to the
  newest message. `#stateBtn` stays as screen-reader text (`idle` / `streaming` / `offline`).
- User messages: right-aligned blue bubble. Assistant: full width, no bubble, text on `--bg`.
- User images render as 72×72 rounded thumbnails above the text; tap → fullscreen viewer.
- Assistant text: 16.5px/1.56, max 68ch. Footer: copy icon, time, tokens; the model only when it
  is not the current one.
- Thinking: `<details>` with a one-line `Thought for 412 tokens` summary.
- Tool card: filled `--surface` row with icon, name, one-line arg summary and duration; a dot only
  while pending, running or failed; body collapsed by default and opened on tap (a failed tool
  opens itself), monospace output max-height 320px scroll.
- Code blocks: `--surface`, mono 13.5px, copy button top-right.
- Composer: auto-growing textarea (max 6 rows) with a bar below it: attach, model, thinking level,
  send. Stop replaces send while streaming. Placeholder `Message pi`.
- Chats and settings are full pages (a side panel from 720px) that stack: chat list, then settings.
  Back, Escape and the back gesture leave one at a time. The list is flat, newest first, grouped by
  day, across all folders; holding a chat offers rename and delete. Leaving a chat while pi works
  asks first, because it stops pi. `+` starts a chat at once in the current folder.
- Settings hold only what works: look and writing are kept on the phone (`web/prefs.js`, loaded in
  `<head>` so the theme never flashes), the rest goes to pi or the server.
- Context sheet: one segmented bar and a row per part. pi reports only the total; its own part is
  measured from the first request, the rest is estimated and scaled to fit (`web/context.js`). The
  `--c-*` colours were checked for colour-blind separation in both themes; check again if they change.
- Thinking sheet: one slim line and a round thumb that settles on the nearest level. The heading
  names the level and slides in from the side the thumb moves to.
- Keyboard: `interactive-widget=resizes-content` lets Chrome shrink the page. Do not add
  `viewport-fit=cover` on Android: the page then reaches under the gesture bar and the open keyboard
  hides that much of the composer. `prefs.js` adds it on iPhones only, where `syncViewport()` follows
  the visible part instead.
- Model sheet: current model and provider first, search field above 8 models.
- Command palette: typing `/` in composer opens a sheet above the composer listing commands grouped
  by source (Skills / Prompts / Extensions) with filtered fuzzy match; tapping inserts `/name `.
- Dialogs: bottom sheet, large tap targets ≥44px, `confirm` = two buttons,
  `select` = option list, `input`/`editor` = textarea + submit. Never auto-dismiss.
- Toasts: under the top bar, max 3, 4s, `notifyType` maps to color.
- Motion: under 200ms (340ms for a sheet opening), transform and opacity only, no backdrop blur; respect `prefers-reduced-motion`.
- No external fonts/CDNs (offline tailnet). Use system stacks; embed nothing.
- Accessibility: focus-visible rings, `aria-live="polite"` transcript, labels on all icon buttons,
  ≥4.5:1 text contrast, no hover-only affordances.
- PWA: `manifest.webmanifest` (name "pi mobile", standalone, theme `#111111`, icons 192/512 + maskable + monochrome),
  `sw.js` cache-first for static shell, network-only for `/api/*`, versioned cache name.
  Bump the cache name with every shell change; an open page reloads itself once after the update.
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
