// Shared between the Node server and the browser.
// F1 live timing sends a full snapshot first and then small deltas. Deltas are
// merged into the snapshot. Arrays in the snapshot are often updated with
// objects that use numeric keys ({"0": {...}}), which this merge handles.

export const REPLACE_TOPICS = new Set(['Position', 'CarData']);

function clone(v) {
  return v === null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v));
}

export function merge(target, source) {
  if (source === null || typeof source !== 'object') return source;
  if (Array.isArray(source)) return clone(source);
  if (target === null || typeof target !== 'object') target = {};

  for (const key of Object.keys(source)) {
    if (key === '_kf' || key === '_deleted') continue;
    const value = source[key];
    if (Array.isArray(target)) {
      const i = Number(key);
      if (Number.isInteger(i) && i >= 0) target[i] = merge(target[i], value);
    } else {
      target[key] = merge(target[key], value);
    }
  }

  const deleted = source._deleted;
  if (Array.isArray(deleted)) {
    for (const key of deleted) {
      if (Array.isArray(target)) {
        const i = Number(key);
        if (Number.isInteger(i)) delete target[i];
      } else {
        delete target[key];
      }
    }
  }
  return target;
}

export function applyMessage(state, topic, data) {
  if (REPLACE_TOPICS.has(topic)) state[topic] = data;
  else state[topic] = merge(state[topic], data);
}

// Values that may arrive as arrays or as objects with numeric keys.
export function list(v) {
  if (!v || typeof v !== 'object') return [];
  return (Array.isArray(v) ? v : Object.values(v)).filter((x) => x !== null && x !== undefined);
}

// F1 timestamps sometimes lack a timezone; they are always UTC.
export function parseUtc(s) {
  if (!s) return NaN;
  if (typeof s === 'number') return s;
  return Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
}
