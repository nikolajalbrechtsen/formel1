import { config } from './config.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const min = LEVELS[config.logLevel] ?? LEVELS.info;

function out(level, args) {
  if (LEVELS[level] < min) return;
  const line = `${new Date().toISOString()} [${level}]`;
  (level === 'error' || level === 'warn' ? console.error : console.log)(line, ...args);
}

export const log = {
  debug: (...a) => out('debug', a),
  info: (...a) => out('info', a),
  warn: (...a) => out('warn', a),
  error: (...a) => out('error', a),
};
