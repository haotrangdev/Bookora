import { pool, query } from '../../db.js';
import { escapeLike } from '../../utils/text.js';
import { notFound } from '../../utils/errors.js';
import { PAGE_SIZE } from '../../utils/pagination.js';

export const soldSql = (id) => `(
  (SELECT COALESCE(SUM(oi.quantity), 0) FROM OrderItem oi JOIN Orders o ON o.orderId = oi.orderId
    WHERE oi.promotionId = ${id} AND o.orderStatus NOT IN ('CANCELLED','EXPIRED','RETURNED','RETURNED_TO_WAREHOUSE'))
  + (SELECT COALESCE(SUM(pi.quantity), 0) FROM PosSaleItem pi JOIN PosSale ps ON ps.saleId = pi.saleId
    WHERE pi.promotionId = ${id} AND ps.voidedAt IS NULL))`;

const phaseSql = `CASE WHEN p.status = 'INACTIVE' THEN 'PAUSED'
                       WHEN p.status = 'EXPIRED' OR p.endAt <= NOW() THEN 'ENDED'
                       WHEN p.startAt > NOW() THEN 'SCHEDULED' ELSE 'RUNNING' END`;

async function loadTargets(conn, promo) {
  const ids = (await query('SELECT targetId FROM PromotionTarget WHERE promotionId = ?', [promo.promotionId], conn)).map((r) => r.targetId);
  if (!ids.length) return [];
  switch (promo.scopeType) {
    case 'CATEGORY':
      return query('SELECT categoryId AS id, name FROM Category WHERE categoryId IN (?) ORDER BY name', [ids], conn);
    case 'PUBLISHER':
      return query('SELECT publisherId AS id, name FROM Publisher WHERE publisherId IN (?) ORDER BY name', [ids], conn);
    default:
      return query(
        `SELECT e.editionId AS id, e.isbn, w.title AS name FROM Edition e JOIN Work w ON w.workId = e.workId WHERE e.editionId IN (?) ORDER BY w.title`,
        [ids],
        conn,
      );
  }
}

export async function listPromotions({ q, phase, page }) {
  const where = [],
    params = [];
  if (q) {
    where.push('p.name LIKE ?');
    params.push(`%${escapeLike(q)}%`);
  }
  if (phase) {
    where.push(`${phaseSql} = ?`);
    params.push(phase);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM Promotion p ${w}`, params);
  const items = await query(
    `SELECT p.promotionId, p.name, p.scopeType, p.discountType, p.discountValue, p.startAt, p.endAt, p.status,
            ${phaseSql} AS phase, p.allowBelowCost, p.maxQty, ${soldSql('p.promotionId')} AS soldQty,
            (SELECT COUNT(*) FROM PromotionTarget t WHERE t.promotionId = p.promotionId) AS targetCount,
            (SELECT COUNT(*) FROM Edition e WHERE e.salePromotionId = p.promotionId) AS appliedEditions
       FROM Promotion p ${w} ORDER BY p.startAt DESC, p.promotionId LIMIT ? OFFSET ?`,
    [...params, PAGE_SIZE.DEFAULT, (page - 1) * PAGE_SIZE.DEFAULT],
  );
  return { items, page, pageSize: PAGE_SIZE.DEFAULT, total, totalPages: Math.ceil(total / PAGE_SIZE.DEFAULT) };
}

export async function getPromotion(promotionId) {
  const [p] = await query(`SELECT p.*, ${phaseSql} AS phase FROM Promotion p WHERE p.promotionId = ?`, [promotionId]);
  if (!p) throw notFound('Không tìm thấy chiến dịch khuyến mãi');
  const targets = await loadTargets(pool, p);
  const [{ appliedEditions }] = await query('SELECT COUNT(*) AS appliedEditions FROM Edition WHERE salePromotionId = ?', [promotionId]);
  const [{ soldQty }] = await query(`SELECT ${soldSql('p.promotionId')} AS soldQty FROM Promotion p WHERE p.promotionId = ?`, [promotionId]);
  return { ...p, targets, appliedEditions, soldQty: Number(soldQty) };
}

export const listRunning = () =>
  query(
    `SELECT p.promotionId, p.name, p.discountType, p.discountValue, p.startAt, p.endAt, p.maxQty, ${soldSql('p.promotionId')} AS soldQty,
            TIMESTAMPDIFF(SECOND, NOW(), p.endAt) AS endsInSeconds,
            (SELECT COUNT(*) FROM Edition e WHERE e.salePromotionId = p.promotionId) AS editionCount
       FROM Promotion p WHERE p.status = 'ACTIVE' AND p.startAt <= NOW() AND p.endAt > NOW() AND (p.maxQty IS NULL OR p.maxQty > ${soldSql('p.promotionId')}) ORDER BY p.endAt LIMIT 10`,
  ).then((rows) =>
    rows.map((r) => ({
      ...r,
      discountValue: Number(r.discountValue),
      editionCount: Number(r.editionCount),
      soldQty: Number(r.soldQty),
      remainingQty: r.maxQty == null ? null : r.maxQty - Number(r.soldQty),
    })),
  );
