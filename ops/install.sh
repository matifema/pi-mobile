#!/usr/bin/env bash
# Idempotent installer for the pi-mobile systemd user unit.
# Re-running is safe: it rewrites the unit, reloads systemd, and leaves data untouched.
set -euo pipefail

REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_NAME="pi-mobile.service"
UNIT_SRC="$REPO_DIR/ops/$UNIT_NAME"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
DATA_DIR="$HOME/.pi-mobile"
TOKEN_FILE="$DATA_DIR/token"
WAIT_SECONDS=15

die() { printf 'error: %s\n' "$*" >&2; exit 1; }
warn() { printf 'warning: %s\n' "$*" >&2; }
loud() { printf '\n!!  %s\n' "$*" >&2; }

[[ -f "$UNIT_SRC" ]] || die "missing unit file: $UNIT_SRC"
[[ -f "$REPO_DIR/server/index.ts" ]] || die "missing $REPO_DIR/server/index.ts"
command -v systemctl >/dev/null 2>&1 || die "systemctl not found; this installer needs systemd"

# The port the service actually listens on, read from the unit so the URL cannot drift.
PORT="$(sed -n 's/^Environment=PORT=//p' "$UNIT_SRC")"
PORT="${PORT%%$'\n'*}"
PORT="${PORT:-8787}"

# The unit runs a fixed checkout with a fixed bun binary; catch a moved repo before enabling.
EXEC_LINE="$(sed -n 's/^ExecStart=//p' "$UNIT_SRC")"
EXEC_LINE="${EXEC_LINE%%$'\n'*}"
EXEC_BIN="${EXEC_LINE%% *}"
[[ -x "$EXEC_BIN" ]] || die "unit ExecStart binary is not executable: $EXEC_BIN"
WORKDIR="$(sed -n 's/^WorkingDirectory=//p' "$UNIT_SRC")"
WORKDIR="${WORKDIR%%$'\n'*}"
[[ -d "$WORKDIR" ]] || die "unit WorkingDirectory does not exist: $WORKDIR"
[[ "$WORKDIR" == "$REPO_DIR" ]] || warn "unit WorkingDirectory ($WORKDIR) differs from this checkout ($REPO_DIR)"

check_bin() { # name fallback
  local name="$1" fallback="$2" found=""
  if found="$(command -v -- "$name" 2>/dev/null)" && [[ -n "$found" ]]; then
    printf 'ok    %-4s %s\n' "$name" "$found"
    return 0
  fi
  if [[ -x "$fallback" ]]; then
    warn "$name is not on PATH; found at $fallback (the unit adds that directory to PATH)"
    return 0
  fi
  die "$name not found on PATH or at $fallback"
}

check_bin bun "$HOME/.bun/bin/bun"
check_bin pi "$HOME/.pi/agent/bin/pi"

# Token file and phone sessions must never be readable by other local users.
install -d -m 700 "$DATA_DIR"
install -d -m 755 "$UNIT_DIR"
install -m 644 "$UNIT_SRC" "$UNIT_DIR/$UNIT_NAME"

if ! systemctl --user daemon-reload; then
  die "systemctl --user failed; run this from a logged-in session with XDG_RUNTIME_DIR set"
fi
if ! systemctl --user enable --now "$UNIT_NAME"; then
  die "could not enable $UNIT_NAME; inspect: journalctl --user -u $UNIT_NAME -n 50"
fi
# `enable --now` does not restart an already-active unit, so a re-run after editing the unit
# file would keep the old process (and its Environment=) while reporting success.
if ! systemctl --user try-restart "$UNIT_NAME"; then
  die "could not restart $UNIT_NAME; inspect: journalctl --user -u $UNIT_NAME -n 50"
fi

# The server writes the token on boot; wait for it instead of printing a URL with an empty token.
token=""
for ((i = 0; i < WAIT_SECONDS * 4; i++)); do
  if [[ -s "$TOKEN_FILE" ]]; then
    token="$(<"$TOKEN_FILE")"
    token="${token//[$'\r\n']/}"
    if [[ -n "$token" ]]; then
      break
    fi
  fi
  sleep 0.25
done

if [[ -z "$token" ]]; then
  systemctl --user --no-pager --lines=0 status "$UNIT_NAME" >&2 || true
  die "no token in $TOKEN_FILE after ${WAIT_SECONDS}s; inspect: journalctl --user -u $UNIT_NAME -n 50"
fi

perms="$(stat -c '%a' "$TOKEN_FILE" 2>/dev/null || stat -f '%Lp' "$TOKEN_FILE" 2>/dev/null || true)"
if [[ "$perms" != "600" ]]; then
  loud "token file $TOKEN_FILE has mode ${perms:-unknown}, not 0600."
  loud "Anyone who can read it can drive pi on this machine."
  loud "Fix it with: chmod 600 $TOKEN_FILE"
fi

if command -v loginctl >/dev/null 2>&1; then
  linger="$(loginctl show-user "$USER" -p Linger --value 2>/dev/null || true)"
  if [[ "$linger" != "yes" ]]; then
    warn "user lingering is off: the service stops when you log out."
    printf '         enable it with: sudo loginctl enable-linger %s\n' "$USER" >&2
  fi
fi

# Wait for the HTTP listener so the printed URL is immediately usable.
if command -v curl >/dev/null 2>&1; then
  for ((i = 0; i < 40; i++)); do
    if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then
      break
    fi
    sleep 0.25
  done
fi

# Same lookup as ops/tailscale-serve.sh; empty when tailscale is absent or down.
tailnet_dns_name() {
  command -v tailscale >/dev/null 2>&1 || return 1
  local json="" dns=""
  json="$(tailscale status --json 2>/dev/null)" || return 1
  if command -v jq >/dev/null 2>&1; then
    dns="$(jq -r '.Self.DNSName // empty' <<<"$json")"
  else
    dns="$(awk -F'"' '{for(i=1;i<NF;i++) if(!f && $i=="DNSName"){print $(i+2); f=1}}' <<<"$json")"
  fi
  [[ -n "$dns" ]] || return 1
  printf '%s\n' "${dns%.}"
}

printf '\npi-mobile is running on http://127.0.0.1:%s/\n' "$PORT"
printf '\nLocal login URL (sets the session cookie, then redirects to /):\n'
printf '  http://127.0.0.1:%s/api/login?token=%s\n' "$PORT" "$token"

if dns="$(tailnet_dns_name)"; then
  # A `tailscale serve` mapping for this port may live on a non-default HTTPS port (:8443, :8444…).
  # Print the URL that is actually configured instead of always assuming 443.
  serve_host="$dns"
  serve_key="$(tailscale serve status --json 2>/dev/null | awk -v target="127.0.0.1:$PORT" '
    /^    "[^"]+": \{$/ {
      key = $0; sub(/^ *"/, "", key); sub(/": \{$/, "", key)
      if (key !~ /\./) key = ""
    }
    key != "" && index($0, target) { print key; exit }
  ')"
  if [[ -n "$serve_key" ]]; then
    serve_port="${serve_key##*:}"
    [[ "$serve_port" == "443" ]] || serve_host="$dns:$serve_port"
  fi
  printf '\nPhone login URL (open on a device in your tailnet):\n'
  printf '  https://%s/api/login?token=%s\n' "$serve_host" "$token"
  if [[ -z "$serve_key" ]]; then
    printf '\nIf tailscale serve is not configured yet: %s/ops/tailscale-serve.sh\n' "$REPO_DIR"
  fi
else
  printf '\nTailscale is not reachable; once it is, run %s/ops/tailscale-serve.sh and open\n' "$REPO_DIR"
  printf '  https://<host>.<tailnet>.ts.net/api/login?token=%s\n' "$token"
fi

printf '\nToken: %s\n' "$TOKEN_FILE"
printf 'Then open the URL on your phone and use "Add to Home Screen".\n'
