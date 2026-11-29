import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { notFound, unprocessable } from '../../utils/errors.js';
import { removeAccents } from '../../utils/text.js';

const FILL = ['subtitle', 'originalTitle', 'description', 'language', 'seriesId', 'volumeNo', 'ageMin', 'ageMax'];

export async function mergeWorks(actor, targetId, sourceId, reason) {
  if (targetId === sourceId) throw unprocessable('Không thể gộp một tác phẩm vào chính nó', 'MERGE_SELF');
  return withTx(async (conn) => {
    const works = await query('SELECT * FROM Work WHERE workId IN (?,?) ORDER BY workId FOR UPDATE', [targetId, sourceId], conn);
    const target = works.find((w) => w.workId === targetId);
    const source = works.find((w) => w.workId === sourceId);
    if (!target || !source) throw notFound('Không tìm thấy tác phẩm');

    const editionIds = (await query('SELECT editionId FROM Edition WHERE workId = ?', [sourceId], conn)).map((r) => r.editionId);
    await query('UPDATE Edition SET workId = ? WHERE workId = ?', [targetId, sourceId], conn);

    const [{ top }] = await query('SELECT COALESCE(MAX(sortOrder), -1) AS top FROM WorkAuthor WHERE workId = ?', [targetId], conn);
    await query(
      'INSERT IGNORE INTO WorkAuthor (workId, authorId, role, sortOrder) SELECT ?, authorId, role, sortOrder + ? FROM WorkAuthor WHERE workId = ?',
      [targetId, top + 1, sourceId],
      conn,
    );
    await query('DELETE FROM WorkAuthor WHERE workId = ?', [sourceId], conn);
    for (const [table, col] of [
      ['WorkCategory', 'categoryId'],
      ['WorkTag', 'tag'],
    ]) {
      await query(`INSERT IGNORE INTO ${table} (workId, ${col}) SELECT ?, ${col} FROM ${table} WHERE workId = ?`, [targetId, sourceId], conn);
      await query(`DELETE FROM ${table} WHERE workId = ?`, [sourceId], conn);
    }

    const fill = FILL.filter((k) => target[k] == null && source[k] != null);
    if (fill.length) await query(`UPDATE Work SET ${fill.map((k) => `${k} = ?`).join(', ')} WHERE workId = ?`, [...fill.map((k) => source[k]), targetId], conn);

    await query('UPDATE WorkSlugAlias SET workId = ? WHERE workId = ?', [targetId, sourceId], conn);
    if (source.slug && source.slug !== target.slug) await query('INSERT IGNORE INTO WorkSlugAlias (slug, workId) VALUES (?,?)', [source.slug, targetId], conn);
    await query('DELETE FROM Work WHERE workId = ?', [sourceId], conn);

    const names = (
      await query('SELECT a.name FROM WorkAuthor wa JOIN Author a ON a.authorId = wa.authorId WHERE wa.workId = ? ORDER BY wa.sortOrder', [targetId], conn)
    ).map((r) => r.name);
    await query('UPDATE Work SET searchText = ? WHERE workId = ?', [removeAccents(`${target.title} ${names.join(' ')}`).toLowerCase(), targetId], conn);

    await audit(conn, {
      actorId: actor.accountId,
      action: 'MERGE_WORKS',
      entityType: 'WORK',
      entityId: targetId,
      oldValue: { sourceWorkId: sourceId, title: source.title, slug: source.slug, editionIds },
      newValue: { workId: targetId, title: target.title },
      reason,
    });
    return { workId: targetId, mergedFrom: sourceId, movedEditions: editionIds.length };
  });
}
