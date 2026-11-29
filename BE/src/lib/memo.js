import { LRUCache } from 'lru-cache';
import { config } from '../config.js';

const stores = { main: new LRUCache({ max: 500 }), wide: new LRUCache({ max: 2000 }) };
const inflight = new Map();
const bypass = () => config.nodeEnv === 'test' && !config.memoForce;

export function memo(key, ttl, fn, { wide = false } = {}) {
  if (bypass()) return fn();
  const store = wide ? stores.wide : stores.main;
  const hit = store.get(key);
  if (hit !== undefined) return Promise.resolve(hit);
  if (inflight.has(key)) return inflight.get(key);
  const p = fn()
    .then((value) => (store.set(key, value, { ttl }), value))
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export const memoClear = () => Object.values(stores).forEach((s) => s.clear());
