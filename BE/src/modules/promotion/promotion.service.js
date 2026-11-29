import { query, withNamedLock, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { notFound, conflict, unprocessable } from '../../utils/errors.js';
import { CODE_STATUS, DISCOUNT_TYPE } from '../../constants.js';
import { logger } from '../../lib/logger.js';
import { soldSql } from './promotion.query.js';

const MAX_REPORTED = 20;

export function promoPrice(listPrice, discountType, discountValue) {
  const off = discountType === DISCOUNT_TYPE.PERCENT ? Math.round((listPrice * discountValue) / 100) : Math.round(discountValue);
  return listPrice - off;
}
const priceSql = (type) => (type === DISCOUNT_TYPE.PERCENT ? 'e.listPrice - ROUND(e.listPrice * ? / 100)' : 'e.listPrice - ?');

function scopeCondition(scopeType, tgt) {
  switch (scopeType) {
    case 'EDITION':
    case 'ISBN_LIST':
      return { sql: `e.editionId IN ${tgt.sql}`, params: [...tgt.params] };
    case 'PUBLISHER':
      return { sql: `e.publisherId IN ${tgt.sql}`, params: [...tgt.params] };
    case 'CATEGORY':
      return {
        sql: `EXISTS (SELECT 1 FROM WorkCategory wc WHERE wc.workId = e.workId AND wc.categoryId IN
                (SELECT categoryId FROM Category WHERE categoryId IN ${tgt.sql} OR parentId IN ${tgt.sql}))`,
        params: [...tgt.params, ...tgt.params],
      };
    default:
      throw new Error(`scopeType không hợp lệ: ${scopeType}`);
  }
}

async function resolveTargets(conn, scopeType, targets) {
  const uniq = [...new Set(targets)];
  if (scopeType === 'ISBN_LIST') {
    const rows = await query('SELECT isbn, editionId FROM Edition WHERE isbn IN (?)', [uniq], conn);
    const found = new Map(rows.map((r) => [r.isbn, r.editionId]));
    const unknown = uniq.filter((i) => !found.has(i));
    if (unknown.length) throw unprocessable('Có ISBN không tồn tại trong danh mục', 'UNKNOWN_ISBN', { isbns: unknown.slice(0, 100) });
    return uniq.map((i) => found.get(i));
  }
  const table = { EDITION: ['Edition', 'editionId'], CATEGORY: ['Category', 'categoryId'], PUBLISHER: ['Publisher', 'publisherId'] }[scopeType];
  const rows = await query(`SELECT ${table[1]} AS id FROM ${table[0]} WHERE ${table[1]} IN (?)`, [uniq], conn);
  const ok = new Set(rows.map((r) => r.id));
  const unknown = uniq.filter((i) => !ok.has(i));
  if (unknown.length) throw unprocessable('Có đối tượng áp dụng không tồn tại', 'UNKNOWN_TARGET', { ids: unknown.slice(0, 100) });
  return uniq;
}

async function checkPricing(conn, { scopeType, targetIds, discountType, discountValue, allowBelowCost }) {
  const tgt = { sql: '(?)', params: [targetIds] };
  const sc = scopeCondition(scopeType, tgt);
  const base = `FROM Edition e JOIN Work w ON w.workId = e.workId WHERE ${sc.sql}`;
  const calc = priceSql(discountType);

  const bad = await query(
    `SELECT e.isbn, w.title, e.listPrice, ${calc} AS promoPrice ${base} AND ${calc} < 1 LIMIT ${MAX_REPORTED}`,
    [discountValue, ...sc.params, discountValue],
    conn,
  );
  if (bad.length) throw unprocessable('Mức giảm làm giá bán nhỏ hơn 1 đồng với một số ấn bản', 'PROMO_INVALID_PRICE', { editions: bad });

  const [{ n }] = await query(`SELECT COUNT(*) AS n ${base}`, sc.params, conn);
  let belowCost = [];
  if (!allowBelowCost) {
    belowCost = await query(
      `SELECT e.isbn, w.title, e.listPrice, e.costPrice, ${calc} AS promoPrice ${base} AND e.costPrice > 0 AND ${calc} < e.costPrice
        ORDER BY e.isbn LIMIT ${MAX_REPORTED}`,
      [discountValue, ...sc.params, discountValue],
      conn,
    );
    if (belowCost.length) {
      throw unprocessable('Giá khuyến mãi thấp hơn giá vốn bình quân. Cần quản trị viên xác nhận bán lỗ kèm lý do.', 'PROMO_BELOW_COST', {
        editions: belowCost,
      });
    }
  }
  return { matchedEditions: n };
}

export async function createPromotion(actor, d) {
  const out = await withTx(async (conn) => {
    const targetIds = await resolveTargets(conn, d.scopeType, d.targets);
    const { matchedEditions } = await checkPricing(conn, { ...d, targetIds });
    const promotionId = uuid();
    await query(
      `INSERT INTO Promotion (promotionId, name, scopeType, discountType, discountValue, startAt, endAt, status, allowBelowCost, belowCostReason, maxQty, createdBy)
       VALUES (?,?,?,?,?,?,?, 'ACTIVE', ?,?,?,?)`,
      [
        promotionId,
        d.name,
        d.scopeType,
        d.discountType,
        d.discountValue,
        d.startAt,
        d.endAt,
        d.allowBelowCost,
        d.allowBelowCost ? d.belowCostReason : null,
        d.maxQty ?? null,
        actor.staffId,
      ],
      conn,
    );
    for (const t of targetIds) await query('INSERT INTO PromotionTarget (promotionId, targetId) VALUES (?,?)', [promotionId, t], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'PROMOTION',
      entityId: promotionId,
      newValue: { ...d, targets: targetIds },
      reason: d.allowBelowCost ? d.belowCostReason : null,
    });
    return { promotionId, matchedEditions };
  });
  await applyPromotions().catch((e) => logger.error({ err: e, scope: 'promotion' }, 'apply'));
  return out;
}

export async function updatePromotion(actor, promotionId, patch) {
  const out = await withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM Promotion WHERE promotionId = ? FOR UPDATE', [promotionId], conn);
    if (!cur) throw notFound('Không tìm thấy chiến dịch khuyến mãi');

    const next = { ...cur };
    for (const k of ['name', 'scopeType', 'discountType', 'discountValue', 'startAt', 'endAt', 'status', 'allowBelowCost', 'maxQty']) {
      if (patch[k] !== undefined) next[k] = patch[k];
    }
    if (patch.allowBelowCost !== undefined || patch.belowCostReason !== undefined) {
      next.belowCostReason = next.allowBelowCost ? (patch.belowCostReason ?? cur.belowCostReason) : null;
    }
    if (next.allowBelowCost && !next.belowCostReason) throw unprocessable('Bán lỗ phải kèm lý do', 'BELOW_COST_REASON_REQUIRED');
    if (!(next.startAt < next.endAt)) throw unprocessable('Thời gian bắt đầu phải trước thời gian kết thúc', 'INVALID_TIME_RANGE');

    if (cur.status === CODE_STATUS.EXPIRED) {
      if (next.endAt <= new Date())
        throw conflict('Chiến dịch đã kết thúc. Hãy gia hạn (đặt thời gian kết thúc ở tương lai) hoặc tạo chiến dịch mới', 'PROMOTION_ENDED');
      if (patch.status === undefined) next.status = 'ACTIVE';
    }
    if (patch.scopeType !== undefined && patch.scopeType !== cur.scopeType && !patch.targets) {
      throw unprocessable('Đổi phạm vi phải gửi kèm danh sách đối tượng áp dụng', 'TARGETS_REQUIRED');
    }

    let targetIds = null;
    if (patch.targets) targetIds = await resolveTargets(conn, next.scopeType, patch.targets);
    else targetIds = (await query('SELECT targetId FROM PromotionTarget WHERE promotionId = ?', [promotionId], conn)).map((r) => r.targetId);

    const pricingChanged = patch.targets || ['scopeType', 'discountType', 'discountValue', 'allowBelowCost'].some((k) => patch[k] !== undefined);
    if (pricingChanged)
      await checkPricing(conn, {
        scopeType: next.scopeType,
        targetIds,
        discountType: next.discountType,
        discountValue: next.discountValue,
        allowBelowCost: next.allowBelowCost,
      });

    const sets = [],
      params = [],
      oldValue = {},
      newValue = {};
    for (const k of ['name', 'scopeType', 'discountType', 'discountValue', 'startAt', 'endAt', 'status', 'allowBelowCost', 'belowCostReason', 'maxQty']) {
      const a = cur[k],
        b = next[k];
      const same =
        a instanceof Date ? a.getTime() === new Date(b).getTime() : k === 'allowBelowCost' ? Number(a) === Number(b) : String(a ?? null) === String(b ?? null);
      if (same) continue;
      sets.push(`${k} = ?`);
      params.push(b);
      oldValue[k] = a;
      newValue[k] = b;
    }
    if (patch.targets) {
      await query('DELETE FROM PromotionTarget WHERE promotionId = ?', [promotionId], conn);
      for (const t of targetIds) await query('INSERT INTO PromotionTarget (promotionId, targetId) VALUES (?,?)', [promotionId, t], conn);
      newValue.targets = targetIds;
    }
    if (!sets.length && !patch.targets) return { promotionId, changed: false };
    if (sets.length) await query(`UPDATE Promotion SET ${sets.join(', ')} WHERE promotionId = ?`, [...params, promotionId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UPDATE',
      entityType: 'PROMOTION',
      entityId: promotionId,
      oldValue,
      newValue,
      reason: next.allowBelowCost ? next.belowCostReason : null,
    });
    return { promotionId, changed: true };
  });
  if (out.changed) await applyPromotions().catch((e) => logger.error({ err: e, scope: 'promotion' }, 'apply'));
  return out;
}

export async function removePromotion(actor, promotionId) {
  const out = await withTx(async (conn) => {
    const [cur] = await query('SELECT * FROM Promotion WHERE promotionId = ? FOR UPDATE', [promotionId], conn);
    if (!cur) throw notFound('Không tìm thấy chiến dịch khuyến mãi');
    const [{ applied }] = await query('SELECT COUNT(*) AS applied FROM Edition WHERE salePromotionId = ?', [promotionId], conn);
    if (cur.startAt > new Date() && applied === 0) {
      await query('DELETE FROM PromotionTarget WHERE promotionId = ?', [promotionId], conn);
      await query('DELETE FROM Promotion WHERE promotionId = ?', [promotionId], conn);
      await audit(conn, { actorId: actor.accountId, action: 'DELETE', entityType: 'PROMOTION', entityId: promotionId, oldValue: cur });
      return { deleted: true };
    }
    if (cur.status !== CODE_STATUS.INACTIVE) {
      await query(`UPDATE Promotion SET status = 'INACTIVE' WHERE promotionId = ?`, [promotionId], conn);
      await audit(conn, {
        actorId: actor.accountId,
        action: 'DEACTIVATE',
        entityType: 'PROMOTION',
        entityId: promotionId,
        oldValue: { status: cur.status },
        newValue: { status: 'INACTIVE' },
      });
    }
    return { deleted: false, status: 'INACTIVE' };
  });
  await applyPromotions().catch((e) => logger.error({ err: e, scope: 'promotion' }, 'apply'));
  return out;
}

export async function applyPromotions() {
  return withNamedLock(
    'bookstore:promotion_apply',
    async (conn) => {
      await conn.beginTransaction();
      try {
        const expired = (await conn.query(`UPDATE Promotion SET status = 'EXPIRED' WHERE status = 'ACTIVE' AND endAt <= NOW()`))[0].affectedRows;

        const running = await query(
          `SELECT x.* FROM (
           SELECT p.*, ${soldSql('p.promotionId')} AS soldQty
             FROM Promotion p WHERE p.status = 'ACTIVE' AND p.startAt <= NOW() AND p.endAt > NOW()
         ) x WHERE x.maxQty IS NULL OR x.maxQty > x.soldQty`,
          [],
          conn,
        );
        const best = new Map();
        let skippedBelowCost = 0;
        for (const p of running) {
          const sc = scopeCondition(p.scopeType, { sql: '(SELECT targetId FROM PromotionTarget WHERE promotionId = ?)', params: [p.promotionId] });
          const rows = await query(`SELECT e.editionId, e.listPrice, e.costPrice FROM Edition e WHERE e.recalledAt IS NULL AND ${sc.sql}`, sc.params, conn);
          for (const e of rows) {
            const price = promoPrice(e.listPrice, p.discountType, p.discountValue);
            if (price < 1 || price >= e.listPrice) continue;
            if (!p.allowBelowCost && e.costPrice > 0 && price < e.costPrice) {
              skippedBelowCost++;
              continue;
            }
            const b = best.get(e.editionId);
            if (!b || price < b.price || (price === b.price && p.promotionId < b.promotionId)) best.set(e.editionId, { price, promotionId: p.promotionId });
          }
        }

        const managed = await query('SELECT editionId FROM Edition WHERE salePromotionId IS NOT NULL', [], conn);
        const changes = [];
        if (best.size) {
          const cur = new Map();
          const ids = [...best.keys()];
          for (let i = 0; i < ids.length; i += 1000) {
            const rows = await query(
              'SELECT editionId, salePrice, salePromotionId FROM Edition WHERE editionId IN (?) FOR UPDATE',
              [ids.slice(i, i + 1000)],
              conn,
            );
            rows.forEach((r) => cur.set(r.editionId, r));
          }
          for (const [editionId, b] of best) {
            const c = cur.get(editionId);
            if (!c) continue;
            if (c.salePromotionId == null && c.salePrice != null && c.salePrice <= b.price) continue;
            if (c.salePrice === b.price && c.salePromotionId === b.promotionId) continue;
            changes.push([editionId, b.price, b.promotionId]);
          }
        }
        for (let i = 0; i < changes.length; i += 500) {
          const chunk = changes.slice(i, i + 500);
          const cases = (col) => `${col} = CASE editionId ${chunk.map(() => 'WHEN ? THEN ?').join(' ')} END`;
          await query(
            `UPDATE Edition SET ${cases('salePrice')}, ${cases('salePromotionId')} WHERE editionId IN (?)`,
            [...chunk.flatMap((c) => [c[0], c[1]]), ...chunk.flatMap((c) => [c[0], c[2]]), chunk.map((c) => c[0])],
            conn,
          );
        }
        const stale = managed.filter((r) => !best.has(r.editionId)).map((r) => r.editionId);
        for (let i = 0; i < stale.length; i += 1000) {
          await query('UPDATE Edition SET salePrice = NULL, salePromotionId = NULL WHERE editionId IN (?)', [stale.slice(i, i + 1000)], conn);
        }
        const applied = changes.length;
        const cleared = stale.length;

        if (applied || cleared || expired) {
          await audit(conn, {
            actorId: null,
            action: 'APPLY',
            entityType: 'PROMOTION_JOB',
            newValue: { applied, cleared, expiredPromotions: expired, skippedBelowCost },
          });
        }
        await conn.commit();
        return { applied, cleared, expired, skippedBelowCost };
      } catch (err) {
        await conn.rollback();
        throw err;
      }
    },
    10,
  );
}

export async function assertPromotionQuota(conn, items) {
  if (!items.length) return;
  const editions = await query(
    'SELECT editionId, salePromotionId, salePrice FROM Edition WHERE editionId IN (?) AND salePromotionId IS NOT NULL',
    [items.map((i) => i.editionId)],
    conn,
  );
  const promoOf = new Map(editions.map((e) => [e.editionId, e]));
  const wanted = new Map();
  for (const i of items) {
    const e = promoOf.get(i.editionId);
    if (e && e.salePrice === i.unitPrice) wanted.set(e.salePromotionId, (wanted.get(e.salePromotionId) ?? 0) + i.quantity);
  }
  if (!wanted.size) return;
  const promos = await query(
    'SELECT promotionId, name, maxQty FROM Promotion WHERE promotionId IN (?) AND maxQty IS NOT NULL ORDER BY promotionId FOR UPDATE',
    [[...wanted.keys()]],
    conn,
  );
  for (const p of promos) {
    const [{ sold }] = await query(`SELECT ${soldSql('?')} AS sold`, [p.promotionId, p.promotionId], conn);
    const remaining = Math.max(0, p.maxQty - Number(sold));
    if (wanted.get(p.promotionId) > remaining) {
      throw conflict(
        remaining > 0
          ? `Chương trình "${p.name}" chỉ còn ${remaining} suất giá khuyến mãi, vui lòng giảm số lượng`
          : `Chương trình "${p.name}" đã hết suất giá khuyến mãi`,
        'PROMO_QUOTA_EXCEEDED',
        { promotionId: p.promotionId, remaining },
      );
    }
  }
}
