import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound } from '../../utils/errors.js';
import { raiseException } from '../../lib/exception.js';

const lockEdition = async (conn, editionId) => {
  const [e] = await query('SELECT editionId, isbn, businessStatus, recalledAt FROM Edition WHERE editionId = ? FOR UPDATE', [editionId], conn);
  if (!e) throw notFound('Không tìm thấy ấn bản');
  return e;
};

export async function recallEdition(actor, editionId, reason) {
  return withTx(async (conn) => {
    const e = await lockEdition(conn, editionId);
    if (e.recalledAt) throw conflict('Ấn bản đã ở trạng thái thu hồi', 'ALREADY_RECALLED');
    await query(
      `UPDATE Edition SET businessStatus = 'DISCONTINUED', salePrice = NULL, salePromotionId = NULL, recalledAt = NOW(), recallReason = ? WHERE editionId = ?`,
      [reason, editionId],
      conn,
    );
    const carts = await query('DELETE FROM CartItem WHERE editionId = ?', [editionId], conn);
    const preorders = await query(`UPDATE Preorder SET status = 'CANCELLED' WHERE editionId = ? AND status IN ('WAITING','NOTIFIED')`, [editionId], conn);
    const orders = await query(
      `SELECT DISTINCT o.orderId, o.orderCode FROM Orders o JOIN OrderItem oi ON oi.orderId = o.orderId
        WHERE oi.editionId = ? AND o.orderStatus IN ('PENDING_PAYMENT','CONFIRMED','PACKING')`,
      [editionId],
      conn,
    );
    for (const o of orders)
      await raiseException(conn, {
        type: 'EDITION_RECALLED',
        refType: 'ORDER',
        refId: o.orderId,
        detail: `Đơn ${o.orderCode} có ISBN ${e.isbn} bị thu hồi: ${reason}`,
      });
    await audit(conn, {
      actorId: actor.accountId,
      action: 'RECALL',
      entityType: 'EDITION',
      entityId: editionId,
      oldValue: { businessStatus: e.businessStatus },
      newValue: { businessStatus: 'DISCONTINUED', recalled: true },
      reason,
    });
    return { editionId, cartsCleared: carts.affectedRows, preordersCancelled: preorders.affectedRows, ordersFlagged: orders.length };
  });
}

export async function liftRecall(actor, editionId, reason) {
  return withTx(async (conn) => {
    const e = await lockEdition(conn, editionId);
    if (!e.recalledAt) throw conflict('Ấn bản không ở trạng thái thu hồi', 'NOT_RECALLED');
    await query(`UPDATE Edition SET businessStatus = 'HIDDEN', recalledAt = NULL, recallReason = NULL WHERE editionId = ?`, [editionId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'LIFT_RECALL',
      entityType: 'EDITION',
      entityId: editionId,
      oldValue: { businessStatus: e.businessStatus, recalled: true },
      newValue: { businessStatus: 'HIDDEN' },
      reason,
    });
    return { editionId, businessStatus: 'HIDDEN' };
  });
}
