import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { windowSql } from '../../utils/sql.js';

const usedSql = `(SELECT COALESCE(SUM(oi.quantity), 0) FROM OrderItem oi JOIN Orders o ON o.orderId = oi.orderId
                   WHERE oi.giftRuleId = r.giftRuleId AND o.orderStatus NOT IN ('CANCELLED','EXPIRED'))`;

const baseSql = `SELECT r.*, w.title, e.format, ${usedSql} AS usedQty,
                        GREATEST(COALESCE(i.qtyOnHand - i.qtyReserved, 0), 0) AS available
                   FROM GiftRule r JOIN Edition e ON e.editionId = r.giftEditionId JOIN Work w ON w.workId = e.workId
                   LEFT JOIN Inventory i ON i.editionId = r.giftEditionId`;

const live = `r.status = 'ACTIVE' AND ${windowSql('r.')}`;

const shape = (r) => ({
  ...r,
  minSubtotal: Number(r.minSubtotal),
  usedQty: Number(r.usedQty),
  remainingGifts: r.maxGifts == null ? null : Math.max(r.maxGifts - Number(r.usedQty), 0),
});

export const loadLiveGifts = async () =>
  (await query(`${baseSql} WHERE ${live}`)).map(shape).filter((r) => r.available >= r.giftQty && (r.maxGifts == null || r.remainingGifts >= r.giftQty));

export const listRunningGifts = async () =>
  (await loadLiveGifts()).map((r) => ({
    giftRuleId: r.giftRuleId,
    name: r.name,
    giftEditionId: r.giftEditionId,
    giftTitle: r.title,
    giftQty: r.giftQty,
    triggerEditionId: r.triggerEditionId,
    triggerQty: r.triggerQty,
    minSubtotal: r.minSubtotal,
    remainingGifts: r.remainingGifts,
    endAt: r.endAt,
  }));

export const listAllGifts = async () => (await query(`${baseSql} ORDER BY r.createdAt DESC`)).map(shape);

export async function getGift(giftRuleId) {
  const [r] = await query(`${baseSql} WHERE r.giftRuleId = ?`, [giftRuleId]);
  if (!r) throw notFound('Không tìm thấy quy tắc quà tặng', 'GIFT_NOT_FOUND');
  return shape(r);
}
