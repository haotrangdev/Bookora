import { query } from '../db.js';
import { uuid } from './security.js';

export async function findOrCreate(conn, table, idCol, name, extra = {}) {
  const [hit] = await query(`SELECT ${idCol} AS id FROM ${table} WHERE name = ? LIMIT 1`, [name], conn);
  if (hit) return hit.id;
  const id = uuid();
  const cols = ['name', ...Object.keys(extra)];
  await query(`INSERT INTO ${table} (${idCol}, ${cols.join(',')}) VALUES (?,${cols.map(() => '?').join(',')})`, [id, name, ...Object.values(extra)], conn);
  return id;
}
