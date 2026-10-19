# Review fixes — 2026-10-19

Fix owner: sole writer this round. Contract unchanged (`SPEC.md` untouched). Every finding was
validated against the code and the pi 1.3.0 docs before changing anything.

## Test baseline

| Run | Before fixes | After fixes |
|---|---|---|
| `PI_BIN=...bun PI_BIN_ARGS=test/fake-pi.ts bun test test/e2e.ts` | 11 pass / 0 fail, 80 expects | **20 pass / 0 fail, 108 expects** |
| Real pi smoke (healthz, login, bootstrap, prompt) | — | healthz `piRunning:true`; bootstrap `deepseek-flash`, 29 commands (14 extension), 46 models; prompt streamed `pong`, `agent_settled`; `/api/bash` → `{output:"hi\n",exitCode:0}` |

New tests live in `test/e2e.ts` (17 acceptance + 3 unit regressions); `test/fake-pi.ts` gained
`__ask_timeout__`, `FAKE_PI_BOOTSTRAP_EVENT` and `FAKE_PI_CANCEL_NEW_SESSION`.

## Findings

### high — `/api/bash` killed by Bun `idleTimeout`
- **Fix:** `server/index.ts:12-16,139` — `idleTimeout` is now `0` (disabled; Bun 1.4.3 accepts it,
  verified a 12 s response survives) so SPEC's 10-minute `BASH_TIMEOUT = 600_000` is honest.
- **Why not 255 s:** Bun rejects `idleTimeout > 255`, and a 255 s cap would break SPEC's frozen
  10-minute bash contract. The reviewer offered "255 s + shorter bash" *or* streaming; disabling
  the timeout keeps the endpoint shape and the contract. Evidence: `Bun.serve({idleTimeout:2})`
  resets a 5 s response; `idleTimeout:300` throws `expects idleTimeout to be 255 or less`;
  `idleTimeout:0` serves a 12 s response.
- **Test:** real-pi `/api/bash echo hi` → `{ok:true,output:"hi\n",exitCode:0}`.

### med — SSE pump ignored `desiredSize` (unbounded buffering on a half-open phone)
- **Fix:** `server/index.ts:348-372` — the stream is now `pull`-driven: `pull()` awaits
  `client.next()` and only runs while the stream queue is below its high-water mark, so a stopped
  reader stops the pump. The `EventClient` queue (max 500) then bounds memory and drops the oldest.
- **Test:** unit regression `review regressions > a slow client drops the oldest envelopes`
  (`test/e2e.ts:590`).

### med — expired cookie left the client retrying SSE forever without login
- **Fix:** `web/app.js:1001-1066` — on `error`, close the source (stops EventSource's fixed 3 s
  loop), call `/api/bootstrap`; a 401 reaches `showLogin()`, otherwise reconnect with exponential
  backoff (1.5 s → 30 s, reset on `open`).
- **Test:** manual/UI harness (16/16, no console errors). Covered by code path; not unit-testable
  without a DOM.

### med — `lastSeq` read after the bootstrap RPCs (event lost in the window)
- **Fix:** `server/session.ts:268-271` snapshots `this.hub.lastSeq` before connecting/reading and
  returns it. `web/app.js:1326-1340` makes `handleMessageEnd` idempotent by
  `role:timestamp:model:stopReason`, because the event in that window is now both in `messages`
  and replayed.
- **Test:** `bootstrap snapshots lastSeq before its reads` (`test/e2e.ts:293`): fake pi emits
  `bootstrap-race` while answering the first `get_messages`; the first bootstrap's `lastSeq` is
  strictly below that event's seq.

### med — dialogs with `timeout` were never expired server-side
- **Fix:** `server/rpc.ts:345-362` — on an `extension_ui_request` with a numeric `timeout`, a timer
  deletes the dialog and publishes `dialog_resolved`. Timers are cleared on answer, exit and
  shutdown (`server/rpc.ts:246,408-429,453`).
- **Test:** `a timed-out dialog is dropped and resolved` (`test/e2e.ts:530`): dialog →
  `dialog_resolved`, gone from `/api/bootstrap`, `/api/dialog` → 400.

### med — `/api/dialog` 4xx trapped the user in a dead sheet
- **Fix:** `web/app.js:2435-2458` — a 4xx drops the dialog from `S.dialogs`, clears
  `activeDialog` and closes the sheet (toast is informational); network/5xx still keep it open.
- **Test:** covered by the UI harness dialog flow; the 4xx branch is client-only.

### med — `compact` used the 30 s RPC timeout
- **Fix:** `server/index.ts:17-18,236-258` — `COMPACT_TIMEOUT = 300_000`; a timeout now returns
  `{ok:true,pending:true}` so the UI keeps showing "compacting…" instead of "compaction failed"
  while pi finishes and emits `compaction_end`.
- **Test:** covered by contract tests that compact still returns `{ok:true}` (fake pi answers
  immediately); the timeout branch is timer-bound.

### med — `listSessions` read every `.jsonl` whole
- **Fix:** `server/sessions.ts:38-44` — reads only the first 2 MB with
  `Bun.file(path).slice(0, READ_LIMIT).text()`.
- **Test:** `a large transcript is named from its head` (`test/e2e.ts:558`) writes a 3 MB file and
  still resolves `head-name` (guards the head-only parse).

### low — queue overflow discarded the whole backlog
- **Fix:** `server/rpc.ts:53-66` — overflow shifts the oldest envelope, keeps the newest, sets
  `overflowed`, closes so the client replays from `Last-Event-ID`.
- **Test:** unit regression asserts length 500, seq 1 dropped, newest kept, `overflowed`/`closed`.

### low — stdin writes ignored backpressure / failures
- **Fix:** `server/rpc.ts:398-406` serialises writes through `writeChain` and returns the write
  promise; `request()` rejects the pending request on a write error (`server/rpc.ts:387-394`);
  `shutdown` awaits the chain before closing stdin.

### low — `contextUsage.percent: null` rendered "ctx 0%"
- **Fix:** `web/app.js:459-464` checks `null`/`undefined` before `Number.isFinite`.

### low — malformed cookie returned 500 `URIError`
- **Fix:** `server/auth.ts:30-38` wraps `decodeURIComponent`; an undecodable cookie is treated as
  absent.
- **Test:** `a malformed session cookie is 401, not 500` (`test/e2e.ts:509`).

### low — chunked bodies bypassed the 20 MB cap
- **Fix:** `server/index.ts:46-90` — keeps the cheap `Content-Length` reject, then measures bytes
  while streaming (discards past the cap) and returns 413.
- **Test:** `chunked request bodies are measured and capped` (`test/e2e.ts:517`) sends both a
  small and a 21 MB streamed body with `Transfer-Encoding: chunked` → 200 / 413.

### low — replay ring pinned base64 images
- **Fix:** `server/rpc.ts:26-40,104-112` — the ring stores an image-stripped clone (live clients
  still get the full record so thumbnails render); depth-capped walk, `data:""` keeps shape.
- **Test:** unit regression asserts live client sees `QUJD`, ring sees `""`, `mimeType` preserved.

### low — every `agent_settled` re-downloaded and re-rendered the whole transcript
- **Deliberately not fixed.** Reducing it means either a message-delta cursor (new endpoint/field,
  frozen contract) or trusting client-side append while bootstrap can race extension commands.
  The change would redesign the refresh path for a performance-only gain; it stays on the list as
  the next optimization after the contract work.

### low — installer reported success without restarting an active unit
- **Fix:** `ops/install.sh:63-68` — `systemctl --user enable --now` followed by `try-restart`.

### low — phone resume from sleep kept a frozen EventSource
- **Fix:** `web/app.js:391-394,1059-1066` — `visibilitychange`→visible and `pageshow` refresh
  bootstrap and reopen the stream when disconnected.

### low — degraded command cache broke extension passthrough while streaming
- **Fix:** `server/session.ts:331-343` — an unknown command with an empty cache is passthrough;
  `server/index.ts:192-193` never attaches `streamingBehavior` to a message starting with `/`.
- **Test:** unit regression `a degraded command cache treats slash commands as passthrough`.

### low — `/api/new-session` ignored `cancelled:true`
- **Fix:** `server/index.ts:260-268` returns `{ok:true,cancelled}` and skips the rename when
  vetoed; `web/app.js:2319-2323` leaves the transcript alone on veto.
- **Test:** `new-session reports an extension veto` (`test/e2e.ts:578`).

## Deliberate deviations / notes

- `idleTimeout: 0` instead of 255 s: see the high finding. This keeps SPEC's 10-minute bash.
- `/api/new-session` and `/api/compact` now include extra fields (`cancelled`, `pending`). SPEC's
  table still returns `{ok:true}`; the additions are backward-compatible and were requested by the
  review.
- `BASH_TIMEOUT` stays 600 s; `COMPACT_TIMEOUT` is 300 s.
- The client still reconnects SSE without `Last-Event-ID` (a fresh `EventSource` cannot set
  headers); it bootstraps first, so the transcript is authoritative. Native `Last-Event-ID`
  resume remains supported and tested for clients that do send it.
- Not fixed: the low finding about `agent_settled` full bootstrap (reason above).

## Commands run

```
PI_BIN=/home/matifema/.bun/bin/bun PI_BIN_ARGS=test/fake-pi.ts /home/matifema/.bun/bin/bun test test/e2e.ts
bun build web/app.js --target=browser --outfile=/tmp/app-check.js
bun build server/index.ts --target=bun --outfile=/tmp/server-check.js
BASE=... TOKEN=... bun test/ui-integration.mjs            # 16/16 checks, 0 console errors
real pi 1.3.0 on port 8793: /healthz, /api/login, /api/bootstrap, /api/prompt (pong), /api/bash
```
