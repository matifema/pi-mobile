# pi-mobile

A phone-sized PWA that drives a real `pi` coding session on this machine: streaming chat, images,
skills/prompt-templates/extension commands, model and thinking control, choosing the working folder
from the phone, session switching across folders, and extension dialogs (`ask_user_question`,
confirms).

It is a small Bun server (zero dependencies, no build step) that spawns **one** `pi --mode rpc`
child. The server binds `127.0.0.1:8787`; `tailscale serve` terminates TLS and publishes it to the
tailnet only. The phone authenticates with a token that is exchanged for an HttpOnly cookie.
The frozen HTTP/SSE contract lives in [SPEC.md](SPEC.md).

<p>
  <img src="shots/readme-chat.png" width="24%" alt="A chat on the phone: your message with two photos, pi's answer, a tool run and a working subagent">
  <img src="shots/readme-files.png" width="24%" alt="An uploaded CSV file, and pi's answers with download buttons for a PDF and an image">
  <img src="shots/readme-models.png" width="24%" alt="The model picker, with the current model selected">
  <img src="shots/readme-light.png" width="24%" alt="The same chat in the light theme">
</p>

The screenshots show demo content.

## Why RPC mode instead of attaching to a TUI session

There is no supported way to attach a second UI to a *running* TUI session. The experimental
remote-session stack was never released (it was source-only) and was removed in pi 1.2.0 —
`@earendil-works/pi-client`, `@earendil-works/pi-protocol`, `@earendil-works/pi-server`, the
CBOR/Unix-socket transport and the `RemoteSession` controller are gone. Shipped pi 1.3.0 has no
attach protocol.

So pi-mobile uses the supported long-lived integration: `pi --mode rpc`, driven over JSONL on
stdin/stdout. Consequences:

- The phone gets **its own** pi process and its own session — not a mirror of a TUI session.
- Phone sessions live in a separate directory (see [Session isolation](#session-isolation)).
- One pi child at a time. Switching workspace restarts it; switching session reloads it, and
  opening a chat that lives in another folder restarts it there first.
- The child is managed by the server: spawn, request/response correlation, SSE fan-out,
  restart with backoff, and graceful shutdown.

## Quickstart

```sh
cd /home/matifema/pi-mobile
./ops/install.sh          # systemd user unit, data dir, token; prints the login URL
./ops/tailscale-serve.sh  # https://<host>.<tailnet>.ts.net -> 127.0.0.1:8787
```

Open the printed login URL on a phone that is on the same tailnet, then use **Add to Home Screen**.

Requirements: Bun ≥ 1.2 (installed: `/home/matifema/.bun/bin/bun`), `pi` on PATH
(`~/.pi/agent/bin/pi`), Tailscale up with HTTPS certificates enabled for the tailnet, and a systemd
user manager. The unit hard-codes this checkout and this bun binary; if you move either, update
`ops/pi-mobile.service` and re-run `./ops/install.sh`.

## Install, token, and the unit

`ops/install.sh` is idempotent. It:

1. verifies `bun` and `pi` (the unit also prepends `~/.bun/bin` and `~/.pi/agent/bin` to PATH,
   because user units start with a minimal PATH),
2. creates `~/.pi-mobile` with mode `700`,
3. installs `ops/pi-mobile.service` to `~/.config/systemd/user/`,
4. runs `systemctl --user daemon-reload` and `systemctl --user enable --now pi-mobile.service`,
5. waits for `~/.pi-mobile/token` and prints the local and tailnet login URLs.

On boot the server reads `~/.pi-mobile/token`; if it is missing it writes 32 random bytes as hex
with mode `0600`. The installer warns loudly if the file is not `0600` — a readable token means
anyone who can read it can drive `pi` as you.

The login URL is the one from SPEC: `GET /api/login?token=<token>` sets the `pm_session` cookie and
redirects to `/`. The cookie is `HMAC-SHA256(token, "pm_session")`, `HttpOnly`, `SameSite=Strict`,
`Max-Age=2592000` (30 days), and `Secure` when the request arrives with `X-Forwarded-Proto: https`.
The raw token is never stored in the cookie, but it is in the URL, so it appears in browser history
and terminal scrollback.

Server logs and a 15 s timeout: if the child fails to boot, the installer prints the unit status
and exits 1 instead of a URL with an empty token; `journalctl --user -u pi-mobile -n 50` has the
reason.

Unit operations:

```sh
systemctl --user status pi-mobile
systemctl --user restart pi-mobile      # after code changes
journalctl --user -u pi-mobile -f       # server log; pi stderr is mirrored here
curl -s http://127.0.0.1:8787/healthz   # {ok, version, piRunning}, no auth
```

A user unit stops when your last session ends unless lingering is enabled. The installer warns about
this; enable it with `sudo loginctl enable-linger $USER`.

The unit sets `Restart=on-failure`, `RestartSec=3`, journal logging, and `KillMode=mixed` so the
server can abort the pi child before the cgroup is torn down. Hardening is deliberately narrow
(`NoNewPrivileges=yes`, no namespaces, no `ProtectHome`/`ProtectSystem`): pi spawns bash/git/language
servers, writes under `$HOME`, and must be able to install packages into the workspace.

## Phone install

1. Join the phone to the tailnet.
2. Open the `https://<host>.<tailnet>.ts.net/api/login?token=...` URL printed by the installer (or
   by `ops/tailscale-serve.sh`). The cookie is set and you land on the app.
3. **iOS Safari:** Share → Add to Home Screen. **Android Chrome:** menu → Add to Home screen /
   Install app.

The PWA needs HTTPS: a service worker and secure cookies do not work over plain `http` on a LAN
address. That is why `tailscale serve` is part of the setup. Do not enable Tailscale Funnel — the
app is meant for the tailnet only.

Each phone needs the login URL once. If the app starts returning 401 (for example after rotating the
token), reopen the current login URL.

## Token rotation

```sh
systemctl --user stop pi-mobile
rm ~/.pi-mobile/token
systemctl --user start pi-mobile
journalctl --user -u pi-mobile -n 20     # startup output includes the login URL
```

The cookie is an HMAC of the token, so every existing cookie stops working immediately. Re-run
`./ops/install.sh` if you prefer the installer to print the URL, or use
`./ops/tailscale-serve.sh` to print it with the tailnet hostname.

## Session isolation

`pi` normally keeps TUI sessions under `~/.pi/agent/sessions/`. pi-mobile passes an explicit
`--session-dir` of `~/.pi-mobile/sessions/<slug-of-cwd>`, so:

- phone chats never appear in the TUI's session picker,
- TUI chats never appear in the phone's session list,
- `/api/sessions` lists only the phone directory for the active workspace,
- deleting `~/.pi-mobile/sessions` deletes phone history without touching TUI history.

`PI_MOBILE_SESSION_DIR` overrides the phone session directory; its default is derived per
workspace so chats from different workspaces stay apart.
The workspace itself defaults to `PI_MOBILE_CWD` or `$HOME`, and `/api/workspace` restarts the pi
child in the new directory.

## Choosing a folder from the phone

The app is not bound to one directory: the session sheet has a **Working folder** row and **New chat**
asks where the chat should run.

- **Browse.** `GET /api/dirs?path=…` lists the laptop's subdirectories (dotfolders hidden unless
  `all=1`, symlinks to directories followed, capped at 400 entries). `~` expands to `$HOME` and a
  relative path resolves against the current workspace.
- **Type.** The path field accepts any path and is the way to jump straight to a deep folder;
  `go` (or Enter) lists it, and the primary action uses exactly what the field says.
- **Create here.** `POST /api/workspace` moves the child (a no-op when the folder is unchanged), then
  `POST /api/new-session` starts the chat. Because pi has one process per workspace, moving folders
  restarts the child — the previous chat keeps its `.jsonl` under the old folder's session dir.
- **Refused while streaming.** Switching folders mid-answer would kill it, so `/api/workspace` and
  `/api/open-session` answer 409 until the turn ends (tap stop).
- **Every folder's chats are listed.** `/api/sessions` groups the phone's sessions by the `cwd` in
  their header, so an old chat is reachable without remembering which folder it lived in. Tapping one
  calls `/api/open-session`, which restarts the child in that session's folder *before* switching —
  otherwise `bash` would keep running in the wrong directory.

## Security

- **Tailnet-only, localhost-bound.** The server binds `127.0.0.1`; only `tailscale serve` exposes it,
  and only to devices allowed by your tailnet ACLs. Never bind `0.0.0.0` and never use Funnel.
- **Token = shell.** Anyone holding the token and tailnet access can send prompts that run `bash` on
  this machine as your user. Treat the phone like an SSH key.
- **`PI_MOBILE_APPROVE` is off by default.** Setting it to `1` adds `--approve`, which trusts
  project-local configuration and resources for the pi process. Project-local extensions and skills
  are code; a repository you cloned but have not read can execute commands the moment a session
  starts in it. Enable it only for repositories you control.
- **Static files are public** on the tailnet (they contain no secrets). Everything under `/api/*`
  requires the session cookie except `/api/login`; `/healthz` is public too.
- **Dialogs are real.** `ask_user_question`, `confirm`, `input`, and `editor` requests from
  extensions are forwarded to the phone; answer them as you would at the TUI.
- **Image payloads** are capped at 12 MB total (413 above that).
- **File downloads** (`/api/file?path=…`) require the same cookie. Paths are resolved against the
  workspace, `~` expands to `$HOME`, and only regular files are served — no directories or devices.
  The endpoint is not sandboxed: any file your user can read can be fetched by a token holder.

## Downloading files

Anything the agent writes can be pulled down from the phone:

- every `read`/`write`/`edit` tool card shows a download button next to its header when the tool
  call carries a `path`/`file_path` argument;
- markdown links to local paths (`[report](/tmp/report.pdf)`, `[x](report.pdf)`, `[x](~/out/x.pdf)`)
  become download links in assistant messages;
- the agent knows this: `server/pi-extension.ts` is loaded into pi with `--extension` and adds a
  prompt section saying that it is used from a phone, that files are handed over as such links, and
  where uploads land. It leaves your own `APPEND_SYSTEM.md` and `AGENTS.md` in effect;
- or hit `/api/file?path=<path>` directly (`&inline=1` to display instead of download).

## Uploading files

The paperclip offers camera, photo library and **Files**. Photos from the first two are resized and
sent as images. Files of any type go to `POST /api/upload?name=…` as a raw body (500 MB each, 10 per
message), are streamed to `~/.pi-mobile/uploads/` (folder `0700`, files `0600`), and never replace an
earlier one: a second `a.pdf` becomes `a-2.pdf`. Spaces and shell characters in names become `_`.
Their absolute paths are appended to the message under `Uploaded files:`, which the app shows as
download links. Nothing is deleted automatically, so clear that folder when it grows.

## Conversation rendering

- **Tool runs collapse.** Consecutive assistant blocks that only think and call tools — with no
  assistant text between them — render as one line, e.g.
  `thought 5 times · used 10 tools · 1 failed`, collapsed by default and kept live while a tool
  runs (`· 2 running`). Tapping the line opens the run; the choice is remembered for that run, so
  the phone keeps showing the conversation instead of a wall of tool output. A tool card inside a
  run stays a one-line row too and opens on tap; only a failed tool opens by itself.
- **`ask_user_question`** gets a native sheet: the question header and text (which the extension
  packs into the dialog title) are shown above the options, and `multiSelect` questions render
  checkbox rows with an optional custom answer. The sheet submits the `1,3; custom` form the
  extension parses. Option previews sit behind a `previews` disclosure.
- **`subagent`** runs get a worker panel instead of the raw `(running...)` placeholder: one row per
  worker with live status, tool count, tokens and duration; expand a row for its task, recent tools,
  model, exit code and final output.
- **Fleet card.** While any worker runs, a card sits above the composer: `2 subagents working` with
  the agent names. Tapping it opens the fleet sheet (`1 working · 3 total`); tapping a worker opens
  its live detail (task, model, turns, tools, tokens, recent tools, recent output). Foreground state
  comes from tool details; async state is parsed from the extension's
  `PI_SUBAGENT_ASYNC_JSON` widget snapshots, so it updates about once a second. Finished runs stay
  in the list for 15 minutes.
- **Completion notices** are compact: agent, status, duration, output line, a `view` button into the
  worker detail, and the full report behind a disclosure. The synthetic parent-wake prompt
  (`Inspect subagent updates above…`) is hidden — it is internal, not something you typed.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | HTTP port on `127.0.0.1`. Set by the unit. |
| `PI_BIN` | `pi` | pi executable to spawn. |
| `PI_BIN_ARGS` | empty | Extra argv appended after the built-in args, split on spaces. Used by tests to run `test/fake-pi.ts`. |
| `PI_MOBILE_CWD` | `$HOME` | Initial workspace (cwd of the pi child). |
| `PI_MOBILE_SESSION_DIR` | `~/.pi-mobile/sessions/<slug-of-cwd>` | Phone session directory passed as `--session-dir`. |
| `PI_MOBILE_APPROVE` | off | `1` adds `--approve` (trust project-local extensions/skills). |

Set them for the service with a drop-in:

```sh
systemctl --user edit pi-mobile.service
# [Service]
# Environment=PI_MOBILE_CWD=/home/matifema/work
# Environment=PI_MOBILE_APPROVE=1
systemctl --user restart pi-mobile.service
```

Changing `PORT` also requires the matching serve entry:
`./ops/tailscale-serve.sh 9000` (the script takes an optional port) or `tailscale serve --bg 9000`.

## Troubleshooting

**Blank transcript while pi boots.** The server spawns the child at startup; `/api/bootstrap`
degrades to best-effort fields instead of failing, so the first render can be empty. Check
`curl -s http://127.0.0.1:8787/healthz` (`piRunning`) and `journalctl --user -u pi-mobile -f`.
The UI refetches bootstrap when pi becomes ready or a `resync` event arrives.

**SSE reconnect after the phone sleeps.** Returning to the app (`visibilitychange`, `pageshow`,
`focus` or `online`) reopens `/api/events` and refetches `/api/bootstrap`, because iOS can leave a
backgrounded `EventSource` reporting `OPEN` while it never delivers another record — that was the
"chat stuck until I reload" state. A reconnect alone replays the missed records; bootstrap is the
backstop and also clears a `streaming` flag whose turn ended while the phone was asleep. Missed
records beyond the retained 2000 envelopes arrive as one `resync`, and a server restart (which
restarts `seq` at 1) is detected by its newer `at` timestamp, so the client resyncs instead of
dropping every later event. A heartbeat (`: ping`) every 25 s keeps an idle connection alive.

**Empty command list until ready.** `commands` in bootstrap come from pi's `get_commands`; until the
child answers, the palette is empty. They appear after the child is ready and a bootstrap/resync
lands (the UI retries once when the `spawn` event reports a child that answered before its
extensions loaded). Skills and prompt templates must exist in the workspace pi loaded.

**Port already in use.** `ss -ltnp | grep ':8787'` identifies the listener. Either stop it or set
another `PORT` via a unit drop-in *and* update serve (`./ops/tailscale-serve.sh <port>`).
`journalctl --user -u pi-mobile` shows the bind error.

**`tailscale serve` refused or the phone gets 502.** Check, in order: `tailscale status` shows
`BackendState: Running`; `curl -s http://127.0.0.1:8787/healthz` answers locally; HTTPS certificates
are enabled for the tailnet (admin console → DNS); `tailscale serve status` lists the proxy. On
permission errors, run with `sudo` or grant yourself operator rights:
`sudo tailscale set --operator=$USER`. The phone must be on the same tailnet and allowed by ACLs.

**Service dies when you log out.** Enable lingering: `sudo loginctl enable-linger $USER`.

**Installer complains about token mode.** `chmod 600 ~/.pi-mobile/token`. The server also chmods an
existing token to `0600` on boot, so a warning that keeps coming back usually means the filesystem
does not support permissions (e.g. a network or FAT mount).

**401 after some time.** The cookie lasts 30 days; reopen the login URL. After a token rotation every
cookie is invalid by design.

## Uninstall

```sh
./ops/uninstall.sh          # stops, disables, removes the unit; keeps ~/.pi-mobile
./ops/uninstall.sh --purge  # also deletes the token and phone sessions
./ops/tailscale-serve.sh --reset
```

The uninstaller never touches the tailscale serve config; `--reset` does that and prints the
remaining status. Lingering, if you enabled it, stays on:
`sudo loginctl disable-linger $USER`.

## File map

```
server/     Bun server: HTTP + SSE, pi RPC child, auth, static files, session list
  index.ts  rpc.ts  session.ts  sessions.ts  dirs.ts  auth.ts  static.ts
web/        PWA shell (index.html, app.js, styles.css, markdown.js, manifest.webmanifest,
            sw.js, icons/)
test/       fake-pi.ts (RPC-speaking fake pi), e2e.ts, ui-integration.mjs (dev harness)
ops/        pi-mobile.service, install.sh, uninstall.sh, tailscale-serve.sh
SPEC.md     frozen HTTP/SSE/auth contract
README.md   this file
package.json  scripts only; no dependencies
```

Runtime files outside the repo:

```
~/.pi-mobile/token                    auth token, mode 0600
~/.pi-mobile/sessions/<slug-of-cwd>/  phone session .jsonl files
~/.config/systemd/user/pi-mobile.service
```

## Development

```sh
bun server/index.ts     # foreground server on 127.0.0.1:8787
bun run fake            # same, with test/fake-pi.ts instead of a real pi
PI_BIN=/home/matifema/.bun/bin/bun PI_BIN_ARGS=test/fake-pi.ts bun test test/e2e.ts
```

The app has a demo mode for UI work without a pi child:
`http://127.0.0.1:8787/?mock=1` (no API calls; useful for screenshots and CSS checks).

`test/ui-integration.mjs` is a dev-only Playwright harness for a running fake server. It uses the
machine's `playwright-core` install, not an app dependency:

```sh
bun run fake                                                              # terminal 1
BASE=http://127.0.0.1:8787 TOKEN=$(cat ~/.pi-mobile/token) bun test/ui-integration.mjs  # terminal 2
```

`PI_BIN_ARGS` is space-separated, so paths with spaces cannot be passed through it.

## Contributors

- [matifema](https://github.com/matifema), author
- Claude (Anthropic's AI model): the December 2026 redesign, file uploads and the phone instructions for the agent
