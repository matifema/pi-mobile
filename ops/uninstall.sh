#!/usr/bin/env bash
# Remove the pi-mobile systemd user unit. Data survives unless --purge is given.
set -euo pipefail

REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_NAME="pi-mobile.service"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
DATA_DIR="$HOME/.pi-mobile"

PURGE=0
for arg in "$@"; do
  case "$arg" in
    --purge) PURGE=1 ;;
    -h | --help)
      cat <<'EOF'
usage: ops/uninstall.sh [--purge]

Stops and disables pi-mobile.service and removes ~/.config/systemd/user/pi-mobile.service.
The token and phone sessions in ~/.pi-mobile are kept unless --purge is given.
EOF
      exit 0
      ;;
    *)
      printf 'error: unknown argument: %s\n' "$arg" >&2
      exit 2
      ;;
  esac
done

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user disable --now "$UNIT_NAME" 2>/dev/null || true
fi

rm -f -- "$UNIT_DIR/$UNIT_NAME"

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user daemon-reload 2>/dev/null || true
  systemctl --user reset-failed "$UNIT_NAME" 2>/dev/null || true
fi

if ((PURGE)); then
  [[ -n "${HOME:-}" ]] || { printf 'error: HOME is not set\n' >&2; exit 1; }
  [[ "$DATA_DIR" == "$HOME/.pi-mobile" ]] || { printf 'error: refusing to purge %s\n' "$DATA_DIR" >&2; exit 1; }
  rm -rf -- "$DATA_DIR"
  printf 'removed service unit and %s (token + phone sessions)\n' "$DATA_DIR"
else
  printf 'removed service unit; kept %s (token + phone sessions)\n' "$DATA_DIR"
  printf 'delete them too with: %s/ops/uninstall.sh --purge\n' "$REPO_DIR"
fi

printf '\nThe tailscale serve entry is left in place. Remove it with:\n'
printf '  %s/ops/tailscale-serve.sh --reset\n' "$REPO_DIR"
