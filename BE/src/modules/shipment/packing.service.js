import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { notifyOrder } from '../../lib/notify.js';
import { conflict, notFound } from '../../utils/errors.js';
import { ORDER_STATUS } from '../../constants.js';
import { normalizeIsbn } from '../../utils/text.js';

export async function scanPacking(actor, orderId, isbns) {
  return withTx(async (conn) => {
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [orderId], conn);
    if (!o) throw notFound('Không tìm thấy đơn hàng');
    if (!['CONFIRMED', 'PACKING'].includes(o.orderStatus))
      throw conflict('Đơn hàng không ở trạng thái đóng gói', 'ORDER_NOT_PACKABLE', { orderStatus: o.orderStatus });
    const items = await query(
      'SELECT e.isbn, oi.quantity FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId WHERE oi.orderId = ?',
      [orderId],
      conn,
    );
    const scanned = new Map();
    for (const i of isbns.map(normalizeIsbn)) scanned.set(i, (scanned.get(i) ?? 0) + 1);
    const lines = items.map((i) => ({ isbn: i.isbn, expected: i.quantity, scanned: scanned.get(i.isbn) ?? 0 }));
    const unexpected = [...scanned.keys()].filter((k) => !items.some((i) => i.isbn === k));
    const complete = !unexpected.length && lines.every((l) => l.scanned === l.expected);
    if (o.orderStatus === ORDER_STATUS.CONFIRMED && lines.some((l) => l.scanned > 0)) {
      await query(`UPDATE Orders SET orderStatus = 'PACKING' WHERE orderId = ?`, [orderId], conn);
      await audit(conn, { actorId: actor.accountId, action: 'START_PACKING', entityType: 'ORDER', entityId: orderId });
      await notifyOrder(conn, o, 'PACKING');
    }
    return { complete, lines, unexpected };
  });
}
