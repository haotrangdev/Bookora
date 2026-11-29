import { query } from '../../db.js';

const normTags = (list = []) => [...new Set(list.map((t) => t.trim().toLowerCase()).filter(Boolean))];

export async function setTags(conn, workId, tags) {
  await query('DELETE FROM WorkTag WHERE workId = ?', [workId], conn);
  for (const tag of normTags(tags)) await query('INSERT INTO WorkTag (workId, tag) VALUES (?,?)', [workId, tag], conn);
}

export async function tagsOf(workId, conn) {
  return (await query('SELECT tag FROM WorkTag WHERE workId = ? ORDER BY tag', [workId], conn)).map((r) => r.tag);
}
