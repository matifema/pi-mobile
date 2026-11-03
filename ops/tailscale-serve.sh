#!/usr/bin/env bash
# Expose the local pi-mobile server (127.0.0.1 by default) to the tailnet over HTTPS.
set -euo pipefail

REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
RESET=0
PORT=""
HTTPS_PORT=""

usage() {
  cat <<'EOF'
usage: ops/tailscale-serve.sh [port] [--https=PORT] [--reset]

  port      local port to expose (default: PORT from ops/pi-mobile.service, 8787)
  --https=N serve on tailnet HTTPS port N instead of the default 443; use this
            when 443 is already taken by another `tailscale serve` mapping
  --reset   remove the tailscale serve configuration and exit

Runs `tailscale serve --bg <port>`, prints the https URL for this machine's
tailnet DNS name, and shows `tailscale serve status`.
EOF
}

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

for arg in "$@"; do
  case "$arg" in
    --reset) RESET=1 ;;
    --https=*)
      HTTPS_PORT="${arg#--https=}"
      [[ "$HTTPS_PORT" =~ ^[0-9]+$ ]] || {
        printf 'error: --https needs a numeric port, got: %s\n' "$HTTPS_PORT" >&2
        exit 2
      }
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    '' | *[!0-9]*)
      printf 'error: unknown argument: %s\n' "$arg" >&2
      usage >&2
      exit 2
      ;;
    *) PORT="$arg" ;;
  esac
done

if [[ -z "$PORT" ]]; then
  PORT="$(sed -n 's/^Environment=PORT=//p' "$REPO_DIR/ops/pi-mobile.service" 2>/dev/null)"
  PORT="${PORT%%$'\n'*}"
  PORT="${PORT:-8787}"
fi

command -v tailscale >/dev/null 2>&1 || die "tailscale CLI not found on PATH"

if ((RESET)); then
  tailscale serve reset
  printf '\nserve config cleared. Current status:\n'
  tailscale serve status || true
  exit 0
fi

# serve works before the backend is up, but a silent 502 on the phone is hard to debug.
if command -v curl >/dev/null 2>&1; then
  if ! curl -fsS --max-time 2 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then
    printf 'warning: nothing answers on http://127.0.0.1:%s/healthz yet; the phone will see 502 until pi-mobile starts\n' "$PORT" >&2
  fi
fi

serve_args=(--bg)
[[ -n "$HTTPS_PORT" ]] && serve_args+=("--https=$HTTPS_PORT")

if ! tailscale serve "${serve_args[@]}" "$PORT"; then
  cat >&2 <<EOF
hint: "access denied" means you are not the tailscale operator for this machine:
        sudo tailscale set --operator=$USER
hint: a certificate error means HTTPS is disabled for the tailnet. Enable
      "HTTPS Certificates" in the Tailscale admin console (DNS page) and retry.
EOF
  exit 1
fi

# First DNSName in the JSON is Self; jq is used when available. Same lookup as ops/install.sh.
json="$(tailscale status --json 2>/dev/null)" || die "tailscale status failed; is tailscale running?"
dns=""
if command -v jq >/dev/null 2>&1; then
  dns="$(jq -r '.Self.DNSName // empty' <<<"$json")"
else
  dns="$(awk -F'"' '{for(i=1;i<NF;i++) if(!f && $i=="DNSName"){print $(i+2); f=1}}' <<<"$json")"
fi
[[ -n "$dns" ]] || die "could not read this machine's DNSName; is tailscale up and MagicDNS enabled?"
dns="${dns%.}"
url_host="$dns"
[[ -n "$HTTPS_PORT" ]] && url_host="$dns:$HTTPS_PORT"

printf '\nServing http://127.0.0.1:%s at:\n  https://%s/\n' "$PORT" "$url_host"

token_file="$HOME/.pi-mobile/token"
printf '\nLogin URL for this machine (open it on a phone in the tailnet):\n'
if [[ -r "$token_file" ]]; then
  token="$(<"$token_file")"
  token="${token//[$'\r\n']/}"
  printf '  https://%s/api/login?token=%s\n' "$url_host" "$token"
else
  printf '  https://%s/api/login?token=<token from ~/.pi-mobile/token>\n' "$url_host"
fi

printf '\nServe status:\n'
tailscale serve status
