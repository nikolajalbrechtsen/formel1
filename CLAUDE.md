# CLAUDE.md – Formel 1 Live

Context for Claude sessions working on this repo. The owner writes in Danish: reply in Danish. UI text is Danish first, with English as the second language.

## What this is

A live F1 "second screen" web app (live timing, favourite team focus, strategy, race control, team radio, track map, calendar, standings). It runs as a Proxmox LXC created by a helper-style script and updates itself from GitHub.

- Repo: https://github.com/nikolajalbrechtsen/formel1 (public, branch `main`)
- Target URL: https://formel1.nikolajalbrechtsen.com (the owner's reverse proxy points at container port 3000; WebSocket path `/ws`)
- The owner has Viaplay (big package). **The app never embeds or restreams Viaplay video** (DRM plus terms of service plus a public domain). It links to Viaplay (`STREAM_URL`) and offers a delay slider so timing matches the TV picture. Do not build restreaming.

## Layout

```
server/            Node (ESM), only dependency: ws
  index.js         HTTP static + /api/* + WebSocket /ws; live channel + lazy demo channel
  f1client.js      SignalR Core client for livetiming.formula1.com/signalrcore
  state.js         LiveState: merge snapshot/deltas, inflate .z topics, derive lap/sector timestamps
  channel.js       one source → state → batched broadcast (200 ms) to browsers
  simulator.js     demo race (SPEED=3x) built from server/fixtures/demo-snapshot.json
  recorder.js      records live sessions to DATA_DIR/recordings/*.jsonl.gz
  replay.js        plays a recording (--replay file --speed n)
  jolpica.js       schedule + standings (api.jolpi.ca), cached
  circuits.js      track outlines (api.multiviewer.app), cached in DATA_DIR/circuits
  assets.js        versioned asset URLs: index.html loads /v/<commit>/css|js (Cloudflare forces a 4 h browser TTL on .js/.css)
public/            vanilla JS ES modules, no build step
  js/merge.js      SHARED by server and browser (merge, applyMessage, list, parseUtc)
  js/app.js        boot, render loop, routing (#/live, #/hold, #/strategi, #/beskeder, #/kalender, #/stilling), notifications, radio
  js/derive.js     state → driver rows, session kind/phase, pit-rejoin, mentionsDriver
  js/i18n.js       DA + EN dictionaries (every key must exist in both)
  js/views/*.js    tower, trackmap, myteam (+driver detail), messages, strategy, schedule, standings, dialogs, toasts
proxmox/ct/formel1.sh             runs on the Proxmox host: creates the LXC, runs the installer
proxmox/install/formel1-install.sh runs inside the LXC: Node 24 (NodeSource), clone to /opt/formel1, systemd
scripts/update.sh                 `update` command + timer target; skips while /api/health says live
deploy/*.service, *.timer         formel1.service, formel1-update.timer (every 30 min)
```

Container paths: app `/opt/formel1` (root-owned git checkout), data `/var/lib/formel1` (user `formel1`), settings `/etc/formel1.env`, command `update` → `/opt/formel1/scripts/update.sh`.

## F1 data facts (checked 2026-12-19)

- `livetiming.formula1.com/signalr` (classic) and `/static/...` (archive, Index.json, .jsonStream) return **401** now. Only `/static/SessionInfo.json` and the team radio MP3s under `/static/<path>TeamRadio/...` are still open.
- `/signalrcore` works without login: POST `negotiate?negotiateVersion=1` → `connectionToken`, carry the AWSALB cookies, WS `wss://…/signalrcore?id=<token>`, handshake `{"protocol":"json","version":1}\x1e`, then invoke `Subscribe` with the topic list. The completion (type 3) carries the full snapshot; updates arrive as `{type:1,target:"feed",arguments:[topic,data,ts]}`. The client must send `{"type":6}` pings.
- Without login, `CarData.z` and `Position.z` are missing (they need an F1 TV token; `F1_TOKEN` is wired through but **untested**). `ChampionshipPrediction`, `PitStopSeries`, `DriverRaceInfo` only appear during sessions.
- Off-season the feed returns the final state of the last session (heartbeat stale) and the app shows it as "Seneste session".
- Formats: leader `GapToLeader` is `""` after the race and possibly `"LAP n"` during it; lapped cars are `"1L"`/`"22L"`; RC `Utc` has no `Z` (always UTC → use `parseUtc`); Heartbeat Utc has 7 fractional digits (Date.parse handles it). Deltas update arrays through numeric-key objects (`{"Sectors":{"1":{...}}}`); `_kf` and `_deleted` are handled in `merge`.
- MultiViewer track coordinates have y pointing **up**. Correct rendering = rotate by `rotation + 90`, then **swap x and y** (the same as f1-dash's `rotate`). Index 0 of the outline is the start/finish line. This was verified against the known direction of 20+ circuits; do not "simplify" it.
- Team colours/names come from `DriverList` (2026: 11 teams incl. Audi and Cadillac). `public/js/teams.js` maps feed and Jolpica names to ids (`red_bull`, `rb`, `aston_martin`, …) that match Jolpica constructorIds.
- Jolpica had no 2027 races on 2026-12-19; the schedule falls back to "season over" until it appears.

## Working on it

- `npm install`, `npm start` (live), `npm run dev:offline` (bundled snapshot), `/?demo=1` (simulated race), `npm test` (node:test, 18 tests).
- Visual check without installing browsers: `playwright-core` in the session scratchpad with `chromium.launch({ channel: 'msedge' })` (Edge is installed), then screenshot and Read the PNG. Do not add Playwright to the repo.
- No Python on the dev machine; use Node or bash for scripting.
- After changing UI strings, add the key to **both** `da` and `en` in `i18n.js`.
- Keep the frontend build-free and dependency-free; the server has a single dependency (`ws`).
- Pushing to `main` deploys: containers pull within ~30 minutes (not during live sessions). Run `npm test` before pushing. To deploy at once, run `pct exec <CTID> -- update` on the Proxmox host (host access for Claude is in the local memory, not in this repo).

## Status / next steps

- Built and visually tested locally on 2026-12-19 (live snapshot, demo, desktop and mobile).
- 2026-12-19: the Proxmox script ran successfully on the owner's host (Debian 13 template, PVE 9). The only noise was perl locale warnings, because `pct exec` passes the host LANG into the container; fixed by `ct_exec` (C.UTF-8) and by generating the host locale in the installer.
- **Not yet tested:** a real live session (the 2027 season starts around March). On the first live weekend, check the logs (`journalctl -u formel1`) and that a recording appears in `/var/lib/formel1/recordings` – it can be replayed locally for debugging.
- Domain: live via Cloudflare Tunnel since 2026-12-19 (README has Nginx Proxy Manager, Cloudflare Tunnel and Caddy steps).
