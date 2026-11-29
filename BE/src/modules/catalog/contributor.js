import { query } from '../../db.js';
import { AUTHOR_ROLE } from '../../constants.js';
import { findOrCreate } from '../../utils/lookup.js';

export const normAuthors = (list = []) => {
  const seen = new Set();
  return list
    .map((a) => (typeof a === 'string' ? { name: a, role: AUTHOR_ROLE.AUTHOR } : { name: a.name, role: a.role ?? AUTHOR_ROLE.AUTHOR }))
    .map((a) => ({ ...a, name: a.name.trim() }))
    .filter((a) => {
      const k = `${a.name.toLowerCase()}|${a.role}`;
      return a.name && !seen.has(k) && seen.add(k);
    });
};

export async function setAuthors(conn, workId, list) {
  await query('DELETE FROM WorkAuthor WHERE workId = ?', [workId], conn);
  for (const [i, a] of normAuthors(list).entries()) {
    const authorId = await findOrCreate(conn, 'Author', 'authorId', a.name);
    await query('INSERT IGNORE INTO WorkAuthor (workId, authorId, role, sortOrder) VALUES (?,?,?,?)', [workId, authorId, a.role, i], conn);
  }
}
