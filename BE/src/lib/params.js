import { query } from '../db.js';

let cache = new Map();
let loadedAt = 0;

async function load() {
  if (cache.size && Date.now() - loadedAt < 30_000) return;
  const rows = await query('SELECT paramKey, paramValue FROM SystemParameter');
  cache = new Map(rows.map((r) => [r.paramKey, r.paramValue]));
  loadedAt = Date.now();
}

async function getParam(key) {
  await load();
  if (!cache.has(key)) throw new Error(`Thiếu tham số hệ thống: ${key}`);
  return cache.get(key);
}
export const getStr = async (key) => (await getParam(key)).trim();
export const getInt = async (key) => parseInt(await getParam(key), 10);
export const isOn = async (key) => (await getInt(key)) === 1;
export const getList = async (key) =>
  (await getParam(key))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
export const invalidateParams = () => {
  loadedAt = 0;
};
