#!/usr/bin/env bash
# Formel 1 Live – Proxmox VE LXC installer
#
# Kør på Proxmox-værten som root:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/nikolajalbrechtsen/formel1/main/proxmox/ct/formel1.sh)"
#
# Standardværdier kan ændres med miljøvariabler, fx:
#   CTID=120 RAM=2048 NET=192.168.1.50/24 GATEWAY=192.168.1.1 bash -c "$(curl -fsSL ...)"
#
# Køres scriptet inde i en eksisterende Formel 1 Live-container, opdateres appen i stedet.
set -Eeuo pipefail

APP="Formel 1 Live"
REPO="${REPO:-nikolajalbrechtsen/formel1}"
BRANCH="${BRANCH:-main}"
RAW="https://raw.githubusercontent.com/${REPO}/${BRANCH}"

CTID="${CTID:-}"
CT_HOSTNAME="${CT_HOSTNAME:-formel1}"
CORES="${CORES:-1}"
RAM="${RAM:-1024}"
SWAP="${SWAP:-512}"
DISK="${DISK:-4}"
BRIDGE="${BRIDGE:-vmbr0}"
NET="${NET:-dhcp}"
GATEWAY="${GATEWAY:-}"
VLAN="${VLAN:-}"
STORAGE="${STORAGE:-}"
TEMPLATE_STORAGE="${TEMPLATE_STORAGE:-}"
APP_PORT="${APP_PORT:-3000}"
ADVANCED="${ADVANCED:-}"

YW=$'\033[33m'
GN=$'\033[1;92m'
RD=$'\033[01;31m'
BL=$'\033[36m'
BD=$'\033[1m'
CL=$'\033[m'

msg_info() { printf ' %s…%s %s\n' "$YW" "$CL" "$1"; }
msg_ok() { printf ' %s✔%s %s\n' "$GN" "$CL" "$1"; }
msg_error() { printf ' %s✖%s %s\n' "$RD" "$CL" "$1" >&2; }
# pct exec carries the host LANG into the container, where that locale is not
# generated yet; C.UTF-8 always exists, so perl/apt stay quiet.
ct_exec() { pct exec "$CTID" -- env LANG=C.UTF-8 LC_ALL=C.UTF-8 "$@"; }
die() {
  msg_error "$1"
  exit 1
}
trap 'msg_error "Fejl på linje $LINENO: $BASH_COMMAND"' ERR

header() {
  clear 2>/dev/null || true
  cat <<EOF

  ${RD}${BD}▌▌ FORMEL 1 LIVE${CL}  ${BD}Proxmox LXC installer${CL}
  Live timing, dit hold, strategi og team radio
  ${BL}https://github.com/${REPO}${CL}

EOF
}

# Already inside an installed container: update instead.
if [[ -x /opt/formel1/scripts/update.sh ]] && ! command -v pct >/dev/null 2>&1; then
  exec /opt/formel1/scripts/update.sh
fi

[[ $EUID -eq 0 ]] || die "Kør scriptet som root på Proxmox-værten."
command -v pct >/dev/null 2>&1 || die "pct blev ikke fundet – kør scriptet på en Proxmox VE-vært."
command -v pveversion >/dev/null 2>&1 || die "Dette ligner ikke en Proxmox VE-vært."
[[ "$(dpkg --print-architecture)" == "amd64" ]] || die "Kun amd64 understøttes."

header

interactive=0
if [[ -t 0 ]] && command -v whiptail >/dev/null 2>&1; then interactive=1; fi

ask() {
  # ask <titel> <standard>
  local v
  v=$(whiptail --title "$APP" --inputbox "$1" 10 64 "$2" 3>&1 1>&2 2>&3) || die "Afbrudt."
  printf '%s' "$v"
}

if [[ -z "$CTID" ]]; then CTID=$(pvesh get /cluster/nextid); fi

if [[ -z "$ADVANCED" && $interactive -eq 1 ]]; then
  if whiptail --title "$APP" --yes-button "Standard" --no-button "Avanceret" --yesno \
    "Brug standardindstillinger?\n\n  Container-ID:  $CTID\n  Hostname:      $CT_HOSTNAME\n  CPU:           $CORES kerne(r)\n  RAM:           $RAM MB\n  Disk:          $DISK GB\n  Netværk:       $BRIDGE, $NET" 17 64; then
    ADVANCED=0
  else
    ADVANCED=1
  fi
fi

if [[ "$ADVANCED" == 1 && $interactive -eq 1 ]]; then
  CTID=$(ask "Container-ID" "$CTID")
  CT_HOSTNAME=$(ask "Hostname" "$CT_HOSTNAME")
  CORES=$(ask "Antal CPU-kerner" "$CORES")
  RAM=$(ask "RAM i MB" "$RAM")
  DISK=$(ask "Diskstørrelse i GB" "$DISK")
  BRIDGE=$(ask "Netværksbro" "$BRIDGE")
  NET=$(ask "IP-adresse: 'dhcp' eller statisk med CIDR, fx 192.168.1.50/24" "$NET")
  if [[ "$NET" != "dhcp" ]]; then GATEWAY=$(ask "Gateway, fx 192.168.1.1" "$GATEWAY"); fi
  VLAN=$(ask "VLAN-tag (tom = intet)" "$VLAN")
  APP_PORT=$(ask "Port til web-appen" "$APP_PORT")
fi

[[ "$CTID" =~ ^[0-9]+$ ]] || die "Ugyldigt container-ID: $CTID"
if pct status "$CTID" >/dev/null 2>&1; then die "Container-ID $CTID er allerede i brug."; fi

pick_storage() {
  local content=$1 preferred=$2
  local -a list=()
  mapfile -t list < <(pvesm status -content "$content" 2>/dev/null | awk 'NR>1 && $3=="active" {print $1}')
  [[ ${#list[@]} -gt 0 ]] || die "Ingen aktiv storage understøtter '$content'."
  # Preferred storage first, then the rest in pvesm order.
  local s
  local -a clean=()
  for s in "${list[@]}"; do
    if [[ "$s" == "$preferred" ]]; then clean+=("$s"); fi
  done
  for s in "${list[@]}"; do
    if [[ -n "$s" && "$s" != "$preferred" ]]; then clean+=("$s"); fi
  done
  if [[ ${#clean[@]} -eq 1 || $interactive -eq 0 ]]; then
    printf '%s' "${clean[0]}"
    return
  fi
  local -a menu=()
  for s in "${clean[@]}"; do menu+=("$s" " "); done
  whiptail --title "$APP" --menu "Vælg storage til $content" 16 64 6 "${menu[@]}" 3>&1 1>&2 2>&3 || die "Afbrudt."
}

[[ -n "$STORAGE" ]] || STORAGE=$(pick_storage rootdir local-lvm)
[[ -n "$TEMPLATE_STORAGE" ]] || TEMPLATE_STORAGE=$(pick_storage vztmpl local)
msg_ok "Storage: ${BD}$STORAGE${CL} (disk), ${BD}$TEMPLATE_STORAGE${CL} (skabeloner)"

msg_info "Finder Debian-skabelon"
pveam update >/dev/null 2>&1 || true
pve_major=$(pveversion | grep -oE 'pve-manager/[0-9]+' | cut -d/ -f2)
pattern='^debian-12-standard_.*_amd64\.tar\.(zst|xz|gz)$'
if [[ "${pve_major:-8}" -ge 9 ]]; then pattern='^debian-1[23]-standard_.*_amd64\.tar\.(zst|xz|gz)$'; fi
TEMPLATE=$(pveam available --section system 2>/dev/null | awk '{print $2}' | grep -E "$pattern" | sort -V | tail -n1 || true)
[[ -n "$TEMPLATE" ]] || die "Fandt ingen Debian-skabelon via pveam."
if ! pveam list "$TEMPLATE_STORAGE" 2>/dev/null | grep -q "$TEMPLATE"; then
  msg_info "Henter $TEMPLATE"
  pveam download "$TEMPLATE_STORAGE" "$TEMPLATE" >/dev/null
fi
msg_ok "Skabelon: $TEMPLATE"

NET0="name=eth0,bridge=${BRIDGE},ip=${NET}"
if [[ "$NET" != "dhcp" && -n "$GATEWAY" ]]; then NET0+=",gw=${GATEWAY}"; fi
if [[ -n "$VLAN" ]]; then NET0+=",tag=${VLAN}"; fi

msg_info "Opretter LXC $CTID ($CT_HOSTNAME)"
pct create "$CTID" "${TEMPLATE_STORAGE}:vztmpl/${TEMPLATE}" \
  --hostname "$CT_HOSTNAME" \
  --cores "$CORES" \
  --memory "$RAM" \
  --swap "$SWAP" \
  --rootfs "${STORAGE}:${DISK}" \
  --net0 "$NET0" \
  --unprivileged 1 \
  --features nesting=1 \
  --onboot 1 \
  --ostype debian \
  --timezone host \
  --tags formel1 \
  --description "Formel 1 Live – https://github.com/${REPO}" >/dev/null
msg_ok "LXC $CTID oprettet"

msg_info "Starter container"
pct start "$CTID"
for i in $(seq 1 45); do
  if ct_exec sh -c 'getent hosts deb.debian.org >/dev/null 2>&1'; then break; fi
  if [[ $i -eq 45 ]]; then die "Containeren fik ikke netværk. Tjek bro ($BRIDGE) og IP-indstillinger."; fi
  sleep 2
done
msg_ok "Container kører og har netværk"

msg_info "Installerer curl i containeren"
ct_exec bash -c "export DEBIAN_FRONTEND=noninteractive; apt-get update -qq >/dev/null && apt-get install -y -qq curl ca-certificates >/dev/null"

msg_info "Installerer $APP (det tager et par minutter)"
ct_exec env REPO="$REPO" BRANCH="$BRANCH" APP_PORT="$APP_PORT" HOST_LANG="${LANG:-}" \
  bash -c "curl -fsSL '${RAW}/proxmox/install/formel1-install.sh' -o /tmp/formel1-install.sh && bash /tmp/formel1-install.sh"

IP=$(ct_exec sh -c "hostname -I | awk '{print \$1}'" || true)
echo
msg_ok "${GN}${APP} er installeret!${CL}"
echo
echo "  Åbn appen:        ${BL}http://${IP:-<container-ip>}:${APP_PORT}${CL}"
echo "  Opdater manuelt:  pct exec ${CTID} -- update"
echo "  Logs:             pct exec ${CTID} -- journalctl -u formel1 -f"
echo "  Indstillinger:    /etc/formel1.env i containeren"
echo
echo "  Appen opdaterer sig selv fra GitHub hver halve time (ikke under live sessioner)."
echo "  Til dit domæne: peg en reverse proxy (fx Nginx Proxy Manager eller Cloudflare Tunnel)"
echo "  på http://${IP:-<container-ip>}:${APP_PORT} og slå WebSocket-understøttelse til."
echo
