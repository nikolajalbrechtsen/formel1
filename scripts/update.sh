#!/usr/bin/env bash
# Opdaterer Formel 1 Live fra GitHub.
#   update        manuel opdatering
#   update auto   bruges af systemd-timeren; springer over under live sessioner
# Everything runs inside main(), so bash has read the whole script before
# `git reset` replaces this file.
set -Eeuo pipefail

main() {
  local mode="${1:-manual}"
  local app_dir=/opt/formel1
  local env_file=/etc/formel1.env
  local port=3000
  local auto_update=1
  if [[ -f "$env_file" ]]; then
    local v
    v=$(grep -E '^PORT=' "$env_file" | tail -n1 | cut -d= -f2- || true)
    if [[ -n "$v" ]]; then port="$v"; fi
    v=$(grep -E '^AUTO_UPDATE=' "$env_file" | tail -n1 | cut -d= -f2- || true)
    if [[ -n "$v" ]]; then auto_update="$v"; fi
  fi
  if [[ $EUID -ne 0 ]]; then
    echo "Kør som root." >&2
    return 1
  fi
  # One update at a time: the timer and a manual `update` can start together,
  # and then both fetch, run npm ci and restart the service.
  exec 9>/run/formel1-update.lock
  if ! flock -w 300 9; then
    echo "En anden opdatering kører stadig – prøv igen om lidt." >&2
    return 1
  fi
  cd "$app_dir"
  # `pct exec` runs with PATH=/sbin:/bin:/usr/sbin:/usr/bin; early installs
  # only linked /usr/local/bin/update, so `pct exec <id> -- update` failed.
  if [[ ! -e /usr/bin/update ]]; then ln -s "$app_dir/scripts/update.sh" /usr/bin/update; fi

  local branch
  branch=$(git rev-parse --abbrev-ref HEAD)
  git fetch --quiet origin "$branch"
  local current target
  current=$(git rev-parse HEAD)
  target=$(git rev-parse "origin/$branch")
  if [[ "$current" == "$target" ]]; then
    if [[ "$mode" != auto ]]; then echo "Formel 1 Live er allerede den nyeste version ($(git rev-parse --short HEAD))."; fi
    return 0
  fi

  if [[ "$mode" == auto ]]; then
    if [[ "$auto_update" != 1 ]]; then return 0; fi
    if curl -fsS --max-time 5 "http://127.0.0.1:${port}/api/health" 2>/dev/null | grep -q '"live":true'; then
      echo "Live session i gang – opdaterer senere."
      return 0
    fi
  fi

  echo "Opdaterer $(git rev-parse --short HEAD) -> $(git rev-parse --short "origin/$branch")"
  local old_lock new_lock
  old_lock=$(git rev-parse HEAD:package-lock.json 2>/dev/null || true)
  git reset --hard --quiet "origin/$branch"
  new_lock=$(git rev-parse HEAD:package-lock.json 2>/dev/null || true)
  if [[ "$old_lock" != "$new_lock" || ! -d node_modules ]]; then
    npm ci --omit=dev --no-audit --no-fund --no-update-notifier --loglevel=error
  fi
  chmod +x scripts/update.sh

  local reload=0 unit
  for unit in formel1.service formel1-update.service formel1-update.timer; do
    if ! cmp -s "deploy/$unit" "/etc/systemd/system/$unit"; then
      install -m 0644 "deploy/$unit" "/etc/systemd/system/$unit"
      reload=1
    fi
  done
  if [[ $reload -eq 1 ]]; then systemctl daemon-reload; fi
  systemctl restart formel1.service
  echo "Opdateret til $(git rev-parse --short HEAD)."
}

main "$@"; exit $?
