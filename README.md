<img src="web/icons/icon.svg" width="72" alt="">

# pi-mobile

Use [pi](https://pi.dev), the coding agent, from your phone. It runs on your computer; you chat with it over Tailscale.

<p>
  <img src="shots/readme-chats.png" width="24%" alt="The chat list, newest first and grouped by day, with the last message under each title">
  <img src="shots/readme-chat.png" width="24%" alt="A chat on the phone: your message with two photos, pi's answer, a tool run and a working subagent">
  <img src="shots/readme-files.png" width="24%" alt="An uploaded CSV file, and pi's answers with download buttons for a PDF and an image">
  <img src="shots/readme-light.png" width="24%" alt="Coloured code in the light theme">
</p>

- Live chat, with photos, slash commands and skills
- Upload any file, and download what pi makes
- All your chats in one searchable list
- Switch model and folder, slide how long pi thinks, and see what fills its context
- Watch subagents work, and answer pi's questions
- No dependencies and no build step

## Install

You need Linux with systemd, [Bun](https://bun.sh) 1.2 or newer, pi, and Tailscale with HTTPS certificates turned on.

1. Clone this repo.
2. In `ops/pi-mobile.service`, change the `/home/hos/...` paths to your own.
3. Run:

```sh
./ops/install.sh          # starts the service
./ops/tailscale-serve.sh  # puts it on your tailnet and prints the login link
```

Open the login link on your phone, then add the page to your home screen.

## Security

**Anyone with the login token can run commands on your computer as you.** Keep pi-mobile on your tailnet, and never expose it with Tailscale Funnel.

To replace the token, delete `~/.pi-mobile/token`, restart the service and run `./ops/tailscale-serve.sh` again for a new link.

## Settings

Set these with `systemctl --user edit pi-mobile`, then restart it.

| Variable | Default | |
|---|---|---|
| `PORT` | `8787` | Local port; the service file sets its own |
| `PI_MOBILE_CWD` | `$HOME` | Folder pi starts in |
| `PI_MOBILE_APPROVE` | off | `1` trusts each project's own pi extensions, which can run code |

Phone chats and uploads are kept in `~/.pi-mobile`, apart from your terminal chats. Uploads stay until you delete them in the app's settings, and deleted chats move to `deleted-chats` there.

## If something is wrong

```sh
systemctl --user restart pi-mobile
journalctl --user -u pi-mobile -n 50
```

- **It stops when you log out:** run `sudo loginctl enable-linger $USER`.
- **The phone asks for a token:** logins last 30 days, so open the login link again.
- **Remove it:** run `./ops/uninstall.sh`, then `./ops/tailscale-serve.sh --reset`. The reset clears every `tailscale serve` entry on that computer, not only this one.

## Development

```sh
bun server/index.ts   # then open http://127.0.0.1:8787/?mock=1 for a demo without pi
PI_BIN=$(which bun) PI_BIN_ARGS=test/fake-pi.ts bun test test/e2e.ts
```

The API and the design rules are in [SPEC.md](SPEC.md).

## Contributors

[matifema](https://github.com/matifema) and Claude, Anthropic's AI model.

pi and its logo belong to the [pi project](https://github.com/earendil-works/pi). This is a separate community app, not an official one.
