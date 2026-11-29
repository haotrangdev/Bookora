import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { uuid } from '../../utils/security.js';
import { notFound, unprocessable } from '../../utils/errors.js';
import { findOrCreate } from '../../utils/lookup.js';
import { uniqueSlug } from '../catalog/index.js';
import { internalIsbn, removeAccents } from '../../utils/text.js';
import { BUSINESS_STATUS, GIFT_FORMAT } from '../../constants.js';
import { getGift } from './gift.query.js';

async function assertEditions(conn, giftEditionId, triggerEditionId) {
  const ids = [giftEditionId, ...(triggerEditionId ? [triggerEditionId] : [])];
  const rows = await query('SELECT editionId, format FROM Edition WHERE editionId IN (?)', [ids], conn);
  const by = new Map(rows.map((r) => [r.editionId, r]));
  if (!by.has(giftEditionId) || (triggerEditionId && !by.has(triggerEditionId))) throw unprocessable('Ấn bản không tồn tại', 'GIFT_BAD_EDITION');
  if (triggerEditionId === giftEditionId) throw unprocessable('Quà không được trùng sách điều kiện', 'GIFT_SAME_EDITION');
}

export async function createGift(actor, d) {
  const giftRuleId = uuid();
  await withTx(async (conn) => {
    await assertEditions(conn, d.giftEditionId, d.triggerEditionId);
    await query(
      `INSERT INTO GiftRule (giftRuleId, name, giftEditionId, giftQty, triggerEditionId, triggerQty, minSubtotal, maxGifts, startAt, endAt, createdBy)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [
        giftRuleId,
        d.name,
        d.giftEditionId,
        d.giftQty,
        d.triggerEditionId ?? null,
        d.triggerQty,
        d.minSubtotal,
        d.maxGifts ?? null,
        d.startAt ?? null,
        d.endAt ?? null,
        actor.staffId ?? null,
      ],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'CREATE', entityType: 'GIFT_RULE', entityId: giftRuleId, newValue: d });
  });
  return getGift(giftRuleId);
}

export async function updateGift(actor, giftRuleId, d) {
  await withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM GiftRule WHERE giftRuleId = ? FOR UPDATE', [giftRuleId], conn);
    if (!cur) throw notFound('Không tìm thấy quy tắc quà tặng', 'GIFT_NOT_FOUND');
    const next = { ...cur, ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined)) };
    if (!next.triggerEditionId && !(Number(next.minSubtotal) > 0)) throw unprocessable('Cần sách điều kiện hoặc giá trị đơn tối thiểu', 'GIFT_NO_CONDITION');
    if (next.startAt && next.endAt && next.startAt >= next.endAt) throw unprocessable('Thời gian kết thúc phải sau thời gian bắt đầu', 'INVALID_TIME_RANGE');
    await assertEditions(conn, next.giftEditionId, next.triggerEditionId);
    await query(
      `UPDATE GiftRule SET name = ?, giftEditionId = ?, giftQty = ?, triggerEditionId = ?, triggerQty = ?, minSubtotal = ?, maxGifts = ?, startAt = ?, endAt = ?, status = ? WHERE giftRuleId = ?`,
      [
        next.name,
        next.giftEditionId,
        next.giftQty,
        next.triggerEditionId,
        next.triggerQty,
        next.minSubtotal,
        next.maxGifts,
        next.startAt,
        next.endAt,
        next.status,
        giftRuleId,
      ],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'UPDATE', entityType: 'GIFT_RULE', entityId: giftRuleId, oldValue: cur, newValue: d });
  });
  return getGift(giftRuleId);
}

export async function createGiftItem(actor, d) {
  return withTx(async (conn) => {
    const workId = uuid();
    const editionId = uuid();
    const publisherId = await findOrCreate(conn, 'Publisher', 'publisherId', 'Quà tặng');
    await query(
      'INSERT INTO Work (workId, title, slug, searchText) VALUES (?,?,?,?)',
      [workId, d.name, await uniqueSlug(conn, d.name), removeAccents(d.name).toLowerCase()],
      conn,
    );
    for (let attempt = 0; ; attempt++) {
      try {
        await query(
          `INSERT INTO Edition (editionId, workId, publisherId, isbn, format, itemType, listPrice, weightGram, businessStatus, vatRate)
           VALUES (?,?,?,?,?, 'GIFT', ?,?,?,?)`,
          [editionId, workId, publisherId, internalIsbn(), GIFT_FORMAT, d.listPrice, d.weightGram, BUSINESS_STATUS.HIDDEN, d.vatRate ?? null],
          conn,
        );
        break;
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY' && /uq_edition_isbn/.test(e.message) && attempt < 4) continue;
        throw e;
      }
    }
    await query('INSERT INTO Inventory (editionId) VALUES (?)', [editionId], conn);
    const [{ isbn, sku }] = await query('SELECT isbn, sku FROM Edition WHERE editionId = ?', [editionId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'CREATE', entityType: 'GIFT_ITEM', entityId: editionId, newValue: { ...d, isbn, sku } });
    return { editionId, workId, sku, isbn, name: d.name };
  });
}
