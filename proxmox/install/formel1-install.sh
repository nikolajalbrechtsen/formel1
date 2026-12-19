#!/usr/bin/env bash
# Formel 1 Live – installation inde i containeren (Debian 12/13).
# Kaldes af proxmox/ct/formel1.sh, men kan også køres direkte på en Debian-maskine som root.
set -Eeuo pipefail

REPO="${REPO:-nikolajalbrechtsen/formel1}"
BRANCH="${BRANCH:-main}"
APP_PORT="${APP_PORT:-3000}"
APP_DIR=/opt/formel1
DATA_DIR=/var/lib/formel1
ENV_FILE=/etc/formel1.env
NODE_MAJOR=24

YW=$'\033[33m'
GN=$'\033[1;92m'
RD=$'\033[01;31m'
CL=$'\033[m'
msg_info() { printf '   %s…%s %s\n' "$YW" "$CL" "$1"; }
msg_ok() { printf '   %s✔%s %s\n' "$GN" "$CL" "$1"; }
trap 'printf "   %s✖%s Fejl på linje %s: %s\n" "$RD" "$CL" "$LINENO" "$BASH_COMMAND" >&2' ERR

[[ $EUID -eq 0 ]] || { echo "Kør som root" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
export LANG=C.UTF-8 LC_ALL=C.UTF-8

msg_info "Opdaterer systemet"
apt-get update -qq
apt-get -y -qq -o Dpkg::Options::="--force-confold" dist-upgrade >/dev/null
msg_ok "System opdateret"

msg_info "Installerer afhængigheder"
apt-get install -y -qq curl ca-certificates git gnupg locales >/dev/null
# Later `pct exec`/`pct enter` from the host carry its LANG (e.g. en_US.UTF-8)
# into the container; generate that locale so perl/apt do not warn.
HOST_LANG="${HOST_LANG:-}"
if [[ "$HOST_LANG" =~ ^[A-Za-z]+_[A-Za-z]+\.[A-Za-z0-9-]+$ ]] \
  && grep -q "^${HOST_LANG} " /usr/share/i18n/SUPPORTED 2>/dev/null; then
  sed -i "s/^# *\(${HOST_LANG} \)/\1/" /etc/locale.gen
  grep -q "^${HOST_LANG} " /etc/locale.gen || grep "^${HOST_LANG} " /usr/share/i18n/SUPPORTED >>/etc/locale.gen
  locale-gen >/dev/null 2>&1 || true
fi
msg_ok "Afhængigheder installeret"

node_ok=0
if command -v node >/dev/null 2>&1; then
  if [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]]; then node_ok=1; fi
fi
if [[ $node_ok -eq 0 ]]; then
  msg_info "Installerer Node.js ${NODE_MAJOR}"
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null
fi
msg_ok "Node.js $(node -v)"

msg_info "Henter Formel 1 Live fra GitHub"
if [[ -d "$APP_DIR/.git" ]]; then
  git -C "$APP_DIR" fetch --quiet origin "$BRANCH"
  git -C "$APP_DIR" reset --hard --quiet "origin/$BRANCH"
else
  git clone --quiet --branch "$BRANCH" "https://github.com/${REPO}.git" "$APP_DIR"
fi
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund --no-update-notifier --loglevel=error >/dev/null
chmod +x "$APP_DIR/scripts/update.sh"
msg_ok "App installeret i $APP_DIR ($(git rev-parse --short HEAD))"

msg_info "Opretter tjeneste"
id formel1 >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin formel1
install -d -o formel1 -g formel1 -m 0750 "$DATA_DIR"
if [[ ! -f "$ENV_FILE" ]]; then
  cat >"$ENV_FILE" <<EOF
# Formel 1 Live – indstillinger. Genstart efter ændringer: systemctl restart formel1
PORT=${APP_PORT}
HOST=0.0.0.0
DATA_DIR=${DATA_DIR}

# Optag live sessioner, så de kan genafspilles (1/0), og hvor mange der gemmes
RECORD=1
RECORD_KEEP=12

# Automatiske opdateringer fra GitHub (1/0). Springes over under live sessioner.
AUTO_UPDATE=1

# Demo-tilstand (simuleret løb) for besøgende (1/0)
DEMO_ENABLED=1

# Link til knappen "Se på Viaplay"
#STREAM_URL=https://viaplay.dk/sport/motorsport/formel-1

# Valgfrit: F1 TV-token giver live GPS-positioner på banekortet
#F1_TOKEN=
EOF
fi
chmod 0644 "$ENV_FILE"
install -m 0644 deploy/formel1.service deploy/formel1-update.service deploy/formel1-update.timer /etc/systemd/system/
# `pct exec` runs with PATH=/sbin:/bin:/usr/sbin:/usr/bin, so the command lives in /usr/bin.
ln -sf "$APP_DIR/scripts/update.sh" /usr/bin/update
systemctl daemon-reload
systemctl enable --now formel1.service >/dev/null 2>&1
systemctl enable --now formel1-update.timer >/dev/null 2>&1
systemctl restart formel1.service
msg_ok "Tjenesten formel1 kører, auto-opdatering er slået til"

msg_info "Venter på at appen svarer"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1 || { echo "Appen svarer ikke – se: journalctl -u formel1" >&2; exit 1; }
msg_ok "Appen svarer på port ${APP_PORT}"

cat >/etc/profile.d/formel1.sh <<'EOF'
#!/bin/sh
ip=$(hostname -I 2>/dev/null | awk '{print $1}')
port=$(grep -E '^PORT=' /etc/formel1.env 2>/dev/null | tail -n1 | cut -d= -f2)
printf '\n  \033[1;31mFormel 1 Live\033[0m  http://%s:%s\n' "$ip" "${port:-3000}"
printf '  update                       opdater fra GitHub\n'
printf '  journalctl -u formel1 -f     se log\n'
printf '  nano /etc/formel1.env        indstillinger\n\n'
EOF
chmod 0644 /etc/profile.d/formel1.sh

apt-get -y -qq autoremove >/dev/null 2>&1 || true
apt-get -y -qq clean >/dev/null 2>&1 || true
msg_ok "Færdig"
