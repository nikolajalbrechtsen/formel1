import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const next = process.argv[i + 1];
  return !next || next.startsWith('--') ? true : next;
}

function bool(v, fallback) {
  if (v === undefined || v === '') return fallback;
  return v === true || /^(1|true|yes|on)$/i.test(String(v));
}

// Read the git commit without running git (the service user does not own the repo).
function gitCommit() {
  try {
    const gitDir = path.join(ROOT, '.git');
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head.slice(0, 7);
    const ref = head.slice(5).trim();
    const refFile = path.join(gitDir, ref);
    if (fs.existsSync(refFile)) return fs.readFileSync(refFile, 'utf8').trim().slice(0, 7);
    const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8');
    const line = packed.split('\n').find((l) => l.endsWith(` ${ref}`));
    return line ? line.slice(0, 7) : '';
  } catch {
    return '';
  }
}

export const config = {
  version: pkg.version,
  commit: gitCommit(),
  port: Number(process.env.PORT || arg('port') || 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
  // Record live sessions to DATA_DIR/recordings so they can be replayed later.
  record: bool(process.env.RECORD, true),
  recordKeep: Number(process.env.RECORD_KEEP || 12),
  // Optional F1 TV subscription token; unlocks car positions and telemetry.
  f1Token: process.env.F1_TOKEN || '',
  // Development sources instead of the real F1 feed.
  replayFile: process.env.REPLAY_FILE || (typeof arg('replay') === 'string' ? arg('replay') : ''),
  replaySpeed: Number(process.env.REPLAY_SPEED || arg('speed') || 1),
  offline: bool(process.env.OFFLINE, false) || bool(arg('offline'), false),
  demoEnabled: bool(process.env.DEMO_ENABLED, true),
  demoSnapshot: path.join(ROOT, 'server', 'fixtures', 'demo-snapshot.json'),
  streamUrl: process.env.STREAM_URL || 'https://viaplay.dk/sport/motorsport/formel-1',
  repoUrl: process.env.REPO_URL || 'https://github.com/nikolajalbrechtsen/formel1',
  logLevel: process.env.LOG_LEVEL || 'info',
};
