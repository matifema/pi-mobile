# Integration notes — server + PWA + ops, first joint run

Date: 2026-10-19. Scope: make the frozen SPEC contract work end to end, fix only integration
defects, prove it with the fake and the real pi, and leave the screenshots in `shots/app-*.png`.

## Verified

- `PI_BIN=/home/matifema/.bun/bin/bun PI_BIN_ARGS=test/fake-pi.ts bun test test/e2e.ts`
  — 11/11 pass, 80 expectations (login, bootstrap, streamed deltas, image base64, skill passthrough,
  409/steer, dialog roundtrip, abort, SSE resume/resync, sessions, static shell).
- Fake pi through Playwright at 390×844 and 1280×800: login, send, streaming, stop, image attach,
  dialog answer, reload resync, palette, sessions/model sheets, `?mock=1` — 16/16 checks, no
  console/page errors (`test/ui-integration.mjs`, dev-only).
- Real pi 1.3.0 (deepseek-flash, thinking off):
  - `/healthz` → `{ok:true,version:"1.0.0",piRunning:true}`
  - `/api/bootstrap` → `deepseek/deepseek-flash`, 29 real commands including `skill:pptx`,
    46 models, workspace `/home/matifema`, in ~20 ms.
  - Short prompt → SSE `message_start`/`message_update`/`text_delta`/`message_end`/`agent_settled`,
    answer `pong`.
  - 1×1 PNG image prompt → user message carried `{"type":"image","data":...,"mimeType":"image/png"}`;
    model answered `Pink`. The same image also went through the browser attach path (canvas →
    JPEG → `/api/prompt` → SSE).
  - Tool call (`bash · echo hi`) rendered as a tool card, output `hi`, green status.
  - Abort of a long answer returned the UI to idle and showed pi's `Request aborted`.
  - `/api/sessions` returned the phone session file/name/mtime/size.
- No token/HMAC/API key in HTML, `web/`, `/api/bootstrap`, or `/api/sessions`. The only token
  occurrence in the server log is the login URL that SPEC requires printing at startup.
- PWA: manifest (standalone, theme `#0a0b0d`, 5 icons 192/512 + maskable) all 200; SW registers and
  controls on reload; `/api/*` and `/healthz` bypass the cache.
- Degraded mode: with `PI_BIN=/nonexistent/pi`, bootstrap still returns `ok:true` (now after 2 s,
  not 15 s) and the UI shows red `offline` after the `/healthz` check.

## Bugs found and fixed

1. **ANSI escape codes leaked into the status bar.** Real pi extensions send `setStatus` strings
   with `\x1b[38;2;…m`. The client rendered the raw codes. Added `plainText()` (CSI strip) and applied
   it to `setStatus`, `notify`, `setTitle`, `set_editor_text`, and `oneLine()`.
2. **Login failure was invisible.** A wrong token produced a toast at z-index 50 behind the modal
   scrim (z-index 100). The login sheet now shows an inline `role="alert"` error and is non-dismissible
   (`dialog: true`), so it cannot be closed into a dead app.
3. **WCAG contrast.** The frozen `--fg-faint` (#6f6b64) is 3.7:1 on ink, and the light `--accent`
   (#a9741a) is 3.67:1 on paper, but SPEC requires ≥4.5:1. Kept both tokens for hairlines/decoration
   and added text-safe variants: `--fg-meta` (#8a867c dark, #6b665e light) and `--accent-text`
   (#f2b544 dark, #8a5c12 light). Status bar, footers, tool args, code labels, sheet notes, palette
   descriptions, placeholders, etc. now use them; the footer and dock-meta `opacity` that defeated
   the ratio was removed.
4. **Bootstrap could race extension loading.** If the first bootstrap lands before pi's skills are
   registered, the palette stays empty. The client now retries bootstrap (up to 6 times, 1.5 s apart,
   only while not streaming) until model/models/commands are present, and it also retries once on a
   successful `spawn` event.
5. **Dead-pi bootstrap stalled 15 s and looked idle.** `bootstrap()` now waits at most 2 s for a
   child and the client calls `/healthz` after bootstrap, so a failed child shows `offline` instead
   of a green idle dot.
6. **Small tap targets.** Message copy targets are now ≥44 px.
7. **Model switch left stale stats.** Switching models now refreshes bootstrap shortly after, so the
   context-window ring and thinking levels follow the new model.

## Remaining risks / not fixed

- **Token in startup log is intentional.** SPEC says to print the login URL; it is the one secret in
  the log. It is also in browser history/terminal scrollback (README documents this). Rotate the token
  to invalidate every cookie.
- **Dialog timeouts.** If pi auto-resolves an extension dialog (`timeout`), the server is not told;
  a later bootstrap can still list that dialog until the user answers. Answering emits
  `dialog_resolved` and closes it, so it is cosmetic, but do not rely on a dialog being answerable
  forever.
- **Every server restart starts a new pi session.** The server passes `--session-dir` + `--name` but
  no `--continue`; the phone can switch to the old session from the Sessions sheet. This is the
  SPEC's spawn contract, not a bug.
- **All phone sessions are named `mobile`** (the default `PI_MOBILE_NAME`). The Sessions sheet shows
  time/size, but the name does not distinguish them; `new-session` supports `{name}` in the API, the
  current UI does not ask for one.
- **No physical keyboard test.** `visualViewport` resizing is wired and a 390×420 viewport keeps the
  composer on screen, but real iOS/Android keyboard behavior was not exercised.
- **Service worker is cache-first with `pi-mobile-v2`** (`/api/*` and `/healthz` are network-only).
  Bump `CACHE` in `web/sw.js` whenever the shell changes, or installed phones keep the old
  app.js/styles.css.
- **46 real models, no search/filter** in the model sheet. It scrolls; filtering is a future nicety.
- **`?mock=1` is a client-only demo mode** (no API calls). It is served publicly; it contains only
  fabricated data.
- **Bootstrap snapshot window.** If an event fires between the bootstrap reads and its `lastSeq`
  snapshot, the client ignores the replayed copy. The next `agent_settled` refresh reconciles it;
  we did not add a stronger snapshot lock.
- **No CSP header.** The shell is same-origin, no inline scripts, no external assets, and markdown is
  escape-first, but there is no defense-in-depth CSP yet.

## Screenshots (`shots/app-*.png`)

- `app-mobile-real.png`, `app-mobile-mock.png`, `app-mobile-empty.png`, `app-mobile-dialog.png`,
  `app-mobile-*.png`: 390×844 CSS at DPR 2 (780×1688 px).
- `app-desktop-real.png`, `app-desktop-mock.png`, `app-desktop-empty-real.png`,
  `app-desktop-*.png`: 1280×800.
- Also captured: light theme (`*-light.png`), login/error, code block, table, tool card open,
  select/input/editor dialogs, offline (dead `PI_BIN`), real status/toast.

## Reproduce the UI run

```sh
bun run fake                                                              # terminal 1 (port 8787)
BASE=http://127.0.0.1:8787 TOKEN=$(cat ~/.pi-mobile/token) bun test/ui-integration.mjs  # terminal 2
```

The harness imports `playwright-core` from the machine image (env `PLAYWRIGHT_MODULE`) and
`CHROME_PATH`; it is not an app dependency and does not run under `bun test`.
