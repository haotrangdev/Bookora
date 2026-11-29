import { query } from '../../db.js';
import { findOrCreate } from '../../utils/lookup.js';

export async function setTranslators(conn, editionId, names = []) {
  await query('DELETE FROM EditionTranslator WHERE editionId = ?', [editionId], conn);
  const uniq = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  for (const [i, name] of uniq.entries()) {
    const authorId = await findOrCreate(conn, 'Author', 'authorId', name);
    await query('INSERT IGNORE INTO EditionTranslator (editionId, authorId, sortOrder) VALUES (?,?,?)', [editionId, authorId, i], conn);
  }
}

export async function translatorsOf(editionIds, conn) {
  const out = new Map(editionIds.map((id) => [id, []]));
  if (!editionIds.length) return out;
  const rows = await query(
    `SELECT et.editionId, a.authorId, a.name FROM EditionTranslator et JOIN Author a ON a.authorId = et.authorId
      WHERE et.editionId IN (?) ORDER BY et.sortOrder, a.name`,
    [editionIds],
    conn,
  );
  for (const r of rows) out.get(r.editionId).push({ authorId: r.authorId, name: r.name });
  return out;
}
