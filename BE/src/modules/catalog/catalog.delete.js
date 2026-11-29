import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { remove } from '../../lib/storage.js';
import { logger } from '../../lib/logger.js';
import { conflict, notFound } from '../../utils/errors.js';

const SOFT_TABLES = ['EditionTranslator', 'EditionImage', 'SupplierEdition', 'CartItem'];
const WORK_TABLES = ['WorkAuthor', 'WorkCategory', 'WorkTag', 'WorkSlugAlias'];
const IN_USE = conflict('Ấn bản đã phát sinh giao dịch hoặc được tham chiếu, không thể xóa. Hãy chuyển sang Ngừng kinh doanh', 'EDITION_IN_USE');

export async function deleteEdition(actor, editionId, reason) {
  const files = await withTx(async (conn) => {
    const [e] = await query('SELECT editionId, workId, isbn, coverImageUrl FROM Edition WHERE editionId = ? FOR UPDATE', [editionId], conn);
    if (!e) throw notFound('Không tìm thấy ấn bản');
    const [inv] = await query('SELECT qtyOnHand, qtyReserved FROM Inventory WHERE editionId = ? FOR UPDATE', [editionId], conn);
    if (inv && (inv.qtyOnHand > 0 || inv.qtyReserved > 0)) throw conflict('Ấn bản còn tồn kho, không thể xóa', 'EDITION_HAS_STOCK');

    const images = await query('SELECT imageId FROM EditionImage WHERE editionId = ?', [editionId], conn);
    for (const t of SOFT_TABLES) await query(`DELETE FROM ${t} WHERE editionId = ?`, [editionId], conn);
    await query('UPDATE Edition SET replacedByEditionId = NULL WHERE replacedByEditionId = ?', [editionId], conn);
    await query('DELETE FROM Inventory WHERE editionId = ?', [editionId], conn);
    try {
      await query('DELETE FROM Edition WHERE editionId = ?', [editionId], conn);
    } catch (err) {
      if (err.code === 'ER_ROW_IS_REFERENCED_2') throw IN_USE;
      throw err;
    }

    const [{ left }] = await query('SELECT COUNT(*) AS `left` FROM Edition WHERE workId = ?', [e.workId], conn);
    if (left === 0) {
      for (const t of WORK_TABLES) await query(`DELETE FROM ${t} WHERE workId = ?`, [e.workId], conn);
      await query('DELETE FROM Work WHERE workId = ?', [e.workId], conn);
    }
    await audit(conn, {
      actorId: actor.accountId,
      action: 'DELETE',
      entityType: 'EDITION',
      entityId: editionId,
      oldValue: { isbn: e.isbn, workId: e.workId, workDeleted: left === 0 },
      reason,
    });
    return [`covers/${editionId}.webp`, `covers/${editionId}.thumb.webp`, ...images.map((i) => `covers/${editionId}/${i.imageId}.webp`)];
  });
  await Promise.all(files.map((k) => remove(k).catch((err) => logger.warn({ err, key: k }, 'không xóa được file'))));
  return { deleted: true };
}
