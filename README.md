# Formel 1 Live

En live "second screen" til Formel 1: live timing, dit eget hold i fokus, strategi, race control og team radio – mens du ser løbet på Viaplay. Kører som en lille container på Proxmox og opdaterer sig selv fra dette repo.

![Live timing](docs/screenshots/live.png)

## Funktioner

- **Live timing** for træning, kvalifikation, sprint og løb: placering, afstand til leder og bilen foran, sidste og bedste omgang, sektortider (lilla/grøn), dæk og dækalder, pitstop og placeringer vundet/tabt siden start. Rækkerne glider på plads ved overhalinger.
- **Vælg dit hold** første gang du åbner appen. Holdets kørere fremhæves overalt, og appens farver skifter til holdets. Tryk på ★ ved en kører for også at følge vedkommende.
- **Mit hold**: kørerkort med placering, kamp mod bilen foran og bagved (med trend pr. omgang), "hvis der pittes nu"-beregning, mini-sektorer, dækstrategi, pitstop og VM-stilling.
- **Banekort** med bilernes positioner, beregnet ud fra tidtagningen (live GPS kræver F1 TV, se nedenfor).
- **Strategi**: dækstrategi for hele feltet og placering pr. omgang.
- **Race control og team radio**: alle beskeder og radioklip – afspil klip direkte, filtrér til dine kørere.
- **Notifikationer** ved safety car, røde flag, pitstop og team radio for dine kørere – også som browser-notifikation, når appen ligger i baggrunden.
- **Forsinkelse (synk med TV)**: live timing er hurtigere end TV-streamet. Sæt forsinkelsen, så tiderne passer med billedet på Viaplay.
- **Kalender** med nedtælling til næste session i din lokale tid og eksport til din kalender (.ics).
- **VM-stilling** for kørere og konstruktører – med live forudsigelse under løbet, når F1 sender den.
- **Demo-tilstand**: et simuleret løb bygget på rigtige data, så appen kan prøves uden for løbsweekender (`/?demo=1`).
- Dansk og engelsk, virker på mobil og kan installeres som app (PWA).

<p align="center"><img src="docs/screenshots/mobil.png" width="300" alt="Mobilvisning"></p>

## Om video og Viaplay

Appen viser **ikke** selve videoen. Viaplays stream er DRM-beskyttet og knyttet til din egen konto, og videresending på en offentlig side ville bryde Viaplays vilkår og ophavsretten. Knappen **"Se på Viaplay"** åbner Viaplay, hvor du ser løbet med dit abonnement. Brug appen ved siden af – på en anden skærm, en tablet eller telefonen – og sæt forsinkelsen, så de to følges ad. Linket kan ændres under indstillinger.

## Installation på Proxmox

Kør denne kommando i Proxmox-værtens shell (som root):

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/nikolajalbrechtsen/formel1/main/proxmox/ct/formel1.sh)"
```

Scriptet spørger, om du vil bruge standardindstillinger eller vælge selv, og gør resten:

1. opretter en uprivilegeret Debian-LXC (1 kerne, 1 GB RAM, 4 GB disk, DHCP på `vmbr0`),
2. installerer Node.js og appen i `/opt/formel1`,
3. starter tjenesten `formel1` på port 3000 og slår automatisk opdatering til.

Til sidst vises adressen, fx `http://192.168.1.50:3000`.

Du kan også angive alt på forhånd med miljøvariabler:

```bash
CTID=120 RAM=2048 NET=192.168.1.50/24 GATEWAY=192.168.1.1 BRIDGE=vmbr0 \
  bash -c "$(curl -fsSL https://raw.githubusercontent.com/nikolajalbrechtsen/formel1/main/proxmox/ct/formel1.sh)"
```

| Variabel | Standard | Betydning |
|---|---|---|
| `CTID` | næste ledige | Container-ID |
| `CT_HOSTNAME` | `formel1` | Hostname |
| `CORES` / `RAM` / `SWAP` / `DISK` | `1` / `1024` / `512` / `4` | CPU, RAM (MB), swap (MB), disk (GB) |
| `BRIDGE` / `NET` / `GATEWAY` / `VLAN` | `vmbr0` / `dhcp` / – / – | Netværk |
| `STORAGE` / `TEMPLATE_STORAGE` | `local-lvm` / `local` | Storage til disk og skabeloner |
| `APP_PORT` | `3000` | Port til web-appen |

## Opdateringer

Appen tjekker GitHub hver halve time og opdaterer sig selv – men aldrig midt i en live session. Opdater manuelt med:

```bash
pct exec <CTID> -- update      # fra Proxmox-værten
update                         # inde i containeren
```

Slå automatisk opdatering fra med `AUTO_UPDATE=0` i `/etc/formel1.env`.

## Eget domæne (fx formel1.nikolajalbrechtsen.com)

Appen er en almindelig webserver på port 3000 og bruger WebSocket på `/ws`. Sæt en reverse proxy foran med HTTPS:

**Nginx Proxy Manager**
1. Opret en DNS-post `formel1` → din offentlige IP (eller proxyens IP internt).
2. *Proxy Hosts → Add*: domæne `formel1.nikolajalbrechtsen.com`, scheme `http`, IP = containerens IP, port `3000`.
3. Slå **Websockets Support** og **Block Common Exploits** til.
4. Under *SSL*: *Request a new certificate* (Let's Encrypt), *Force SSL*, *HTTP/2*.

**Cloudflare Tunnel** (domænet skal ligge på Cloudflare)
1. Cloudflare-dashboardet → *Networking → Tunnels* → *Create Tunnel* → *Cloudflared*, giv den et navn.
2. Vælg *Debian* og *64-bit*, og kør installationskommandoerne i containeren (`pct enter <CTID>`). Containeren kører som root uden `sudo`, så kør `apt-get install -y sudo` først, eller fjern `sudo` fra kommandoerne.
3. Tunnelen → *Routes* → *Add route* → *Published application*: subdomæne `formel1`, domæne `nikolajalbrechtsen.com`, Service URL `http://127.0.0.1:3000`.
4. WebSocket virker automatisk gennem Cloudflare. Sæt ikke Cloudflare Access foran, hvis appen skal være åben for alle.

Kører `cloudflared` allerede et andet sted på dit netværk, så tilføj bare ruten i den eksisterende tunnel med `http://<container-ip>:3000`, og giv containeren en fast IP.

**Caddy**
```
formel1.nikolajalbrechtsen.com {
    reverse_proxy <container-ip>:3000
}
```

## Indstillinger

`/etc/formel1.env` i containeren (genstart bagefter med `systemctl restart formel1`):

| Variabel | Standard | Betydning |
|---|---|---|
| `PORT` | `3000` | Port |
| `RECORD` / `RECORD_KEEP` | `1` / `12` | Optag live sessioner til genafspilning, og hvor mange der gemmes |
| `AUTO_UPDATE` | `1` | Automatisk opdatering fra GitHub |
| `DEMO_ENABLED` | `1` | Demo-tilstand for besøgende |
| `STREAM_URL` | Viaplay F1 | Standardlink for knappen "Se på Viaplay" |
| `F1_TOKEN` | – | Valgfrit F1 TV-token, giver live GPS-positioner på banekortet |

Logs: `journalctl -u formel1 -f`. Optagelser ligger i `/var/lib/formel1/recordings`.

## Udvikling

Kræver Node.js 20 eller nyere.

```bash
npm install
npm start                    # http://localhost:3000 – forbinder til F1 live timing
npm run dev                  # genstarter ved ændringer
npm run dev:offline          # bruger det medfølgende snapshot, ingen forbindelse til F1
node server/index.js --replay data/recordings/<fil>.jsonl.gz --speed 5   # genafspil en optagelse
npm test
```

Åbn `http://localhost:3000/?demo=1` for at se et simuleret løb.

Der er intet build-step: frontenden er almindelig JavaScript (ES-moduler) i `public/`, serveren er Node i `server/`, og den eneste afhængighed er `ws`.

## Datakilder

- **F1 Live Timing** (`livetiming.formula1.com/signalrcore`): timing, dæk, race control, team radio, vejr. Bilernes GPS-positioner og telemetri kræver et F1 TV-abonnement, så banekortet beregner positionerne ud fra sektortider.
- **Jolpica** (`api.jolpi.ca`): kalender og VM-stilling.
- **MultiViewer** (`api.multiviewer.app`): banernes form.

F1's live timing er ikke et officielt, dokumenteret API og kan ændre sig uden varsel.

## Licens

MIT. Uofficiel fan-app – ikke tilknyttet Formula 1, FOM, FIA eller Viaplay. "Formula 1", "F1" og relaterede navne er varemærker tilhørende Formula One Licensing B.V.
