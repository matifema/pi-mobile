# pi-mobile — start here

Repo: `/home/matifema/pi-mobile`. Bun: `/home/matifema/.bun/bin/bun` (v1.4.3).

Read `SPEC.md` immediately after this file. It is **frozen**: endpoint names, JSON field names, SSE
envelope, auth, file ownership, and design tokens. Do not rename or redesign anything. If something
is impossible, implement the closest thing and write `NOTES-<agent>.md`.

Pi protocol docs (read the ones relevant to you):
`/home/matifema/.pi/agent/install/releases/1.3.0/node_modules/@earendil-works/pi-coding-agent/docs/`
— `rpc.md`, `rpc-commands.md`, `json.md`, `rpc-extension-ui.md`, `message-types.md`, `skills.md`.
Worked client example: `.../examples/rpc-extension-ui.ts`.

## Hard rules

- **Zero runtime dependencies.** No `bun add`, no `npm install`, no CDN, no web fonts. Nothing may
  need a build step.
- Stay inside `/home/matifema/pi-mobile`. Outside files are read-only.
- Touch only the files your task assigns. `SPEC.md` and `package.json` are read-only.
- No git commits, no branch changes, no `git checkout`.
- Verify by running. "It should work" is not a report.
- Never use `readline` for pi stdout; split bytes on LF only.
- Kill every process you spawn. Leave no orphan `bun`, `pi`, or dev server.

## Report format (<=25 lines)

Files written · exact commands run · what passed/failed · deviations · what the next agent must know.
