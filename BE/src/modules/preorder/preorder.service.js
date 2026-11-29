import { query, withTx } from '../../db.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { pushToCustomer } from '../../lib/inbox.js';
import { getInt, isOn } from '../../lib/params.js';
import { uuid } from '../../utils/security.js';
import { isoDate } from '../../utils/date.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { BUSINESS_STATUS, PREORDER_STATUS as S } from '../../constants.js';
import { AVAILABLE_SQL } from '../../utils/sql.js';

const ACTIVE = `('${S.WAITING}','${S.NOTIFIED}')`;

const positionOf = async (p, conn) => {
  if (p.status !== S.WAITING) return null;
  const [{ n }] = await query(
    `SELECT COUNT(*) AS n FROM Preorder WHERE editionId = ? AND status = 'WAITING' AND (createdAt < ? OR (createdAt = ? AND preorderId <= ?))`,
    [p.editionId, p.createdAt, p.createdAt, p.preorderId],
    conn,
  );
  return Number(n);
};

export async function createPreorder(customerId, { editionId, quantity }) {
  if (!(await isOn('PREORDER_ENABLED'))) throw unprocessable('Chưa mở đặt trước', 'PREORDER_DISABLED');
  const maxQty = await getInt('PREORDER_MAX_QTY');
  if (quantity > maxQty) throw unprocessable(`Mỗi lượt đặt trước tối đa ${maxQty} cuốn`, 'PREORDER_QTY_EXCEEDED', { max: maxQty });
  const maxActive = await getInt('PREORDER_MAX_ACTIVE');
  return withTx(async (conn) => {
    const [e] = await query(
      `SELECT e.businessStatus, e.expectedAt, ${AVAILABLE_SQL} AS available FROM Edition e LEFT JOIN Inventory i ON i.editionId = e.editionId WHERE e.editionId = ?`,
      [editionId],
      conn,
    );
    if (!e) throw notFound('Không tìm thấy sách');
    if (e.businessStatus !== BUSINESS_STATUS.ON_SALE) throw unprocessable('Sách không còn bán', 'EDITION_UNAVAILABLE');
    if (e.available > 0) throw conflict('Sách đang có hàng, bạn có thể đặt mua ngay', 'IN_STOCK');

    const [cur] = await query('SELECT * FROM Preorder WHERE customerId = ? AND editionId = ? FOR UPDATE', [customerId, editionId], conn);
    if (cur?.status === S.NOTIFIED) throw conflict('Bạn đã được báo có hàng cho đăng ký này', 'PREORDER_ALREADY_NOTIFIED');
    if (!cur || cur.status !== S.WAITING) {
      const [{ n }] = await query(`SELECT COUNT(*) AS n FROM Preorder WHERE customerId = ? AND status IN ${ACTIVE}`, [customerId], conn);
      if (n >= maxActive) throw unprocessable(`Tối đa ${maxActive} đăng ký đặt trước cùng lúc`, 'PREORDER_LIMIT', { max: maxActive });
    }
    let preorderId = cur?.preorderId;
    if (!cur) {
      preorderId = uuid();
      await query('INSERT INTO Preorder (preorderId, customerId, editionId, quantity) VALUES (?,?,?,?)', [preorderId, customerId, editionId, quantity], conn);
    } else if (cur.status === S.WAITING) {
      await query('UPDATE Preorder SET quantity = ? WHERE preorderId = ?', [quantity, preorderId], conn);
    } else {
      await query(
        `UPDATE Preorder SET status = 'WAITING', quantity = ?, createdAt = NOW(), notifiedAt = NULL, expiresAt = NULL WHERE preorderId = ?`,
        [quantity, preorderId],
        conn,
      );
    }
    const [p] = await query('SELECT * FROM Preorder WHERE preorderId = ?', [preorderId], conn);
    return { preorderId, editionId, quantity, status: p.status, position: await positionOf(p, conn), expectedAt: e.expectedAt ? isoDate(e.expectedAt) : null };
  });
}

export async function listPreorders(customerId) {
  const rows = await query(
    `SELECT p.*, w.title, e.expectedAt,
            CASE WHEN p.status = 'WAITING' THEN (SELECT COUNT(*) FROM Preorder q WHERE q.editionId = p.editionId AND q.status = 'WAITING'
              AND (q.createdAt < p.createdAt OR (q.createdAt = p.createdAt AND q.preorderId <= p.preorderId))) END AS position
       FROM Preorder p JOIN Edition e ON e.editionId = p.editionId JOIN Work w ON w.workId = e.workId
      WHERE p.customerId = ? ORDER BY p.createdAt DESC LIMIT 100`,
    [customerId],
  );
  const items = rows.map((p) => ({
    preorderId: p.preorderId,
    editionId: p.editionId,
    title: p.title,
    quantity: p.quantity,
    status: p.status,
    position: p.position == null ? null : Number(p.position),
    expectedAt: p.expectedAt ? isoDate(p.expectedAt) : null,
    notifiedAt: p.notifiedAt,
    expiresAt: p.expiresAt,
    createdAt: p.createdAt,
  }));
  return { items, total: items.length };
}

export async function cancelPreorder(customerId, preorderId) {
  const r = await query(`UPDATE Preorder SET status = 'CANCELLED' WHERE preorderId = ? AND customerId = ? AND status IN ${ACTIVE}`, [preorderId, customerId]);
  if (r.affectedRows === 1) return { preorderId, status: S.CANCELLED };
  const [p] = await query('SELECT status FROM Preorder WHERE preorderId = ? AND customerId = ?', [preorderId, customerId]);
  if (!p) throw notFound('Không tìm thấy đăng ký đặt trước');
  throw conflict('Đăng ký này không còn hiệu lực', 'PREORDER_NOT_ACTIVE');
}

async function allocate(editionId, title, hours) {
  return withTx(async (conn) => {
    const [inv] = await query('SELECT qtyAvailable FROM Inventory WHERE editionId = ? FOR UPDATE', [editionId], conn);
    const [{ held }] = await query(`SELECT COALESCE(SUM(quantity), 0) AS held FROM Preorder WHERE editionId = ? AND status = 'NOTIFIED'`, [editionId], conn);
    let left = inv.qtyAvailable - Number(held);
    const waiting = await query(
      `SELECT p.preorderId, p.customerId, p.quantity, a.email, c.fullName FROM Preorder p JOIN Customer c ON c.customerId = p.customerId JOIN Account a ON a.accountId = c.accountId
        WHERE p.editionId = ? AND p.status = 'WAITING' ORDER BY p.createdAt, p.preorderId`,
      [editionId],
      conn,
    );
    let sent = 0;
    for (const p of waiting) {
      if (p.quantity > left) break;
      await query(
        `UPDATE Preorder SET status = 'NOTIFIED', notifiedAt = NOW(), expiresAt = NOW() + INTERVAL ? HOUR WHERE preorderId = ?`,
        [hours, p.preorderId],
        conn,
      );
      await enqueueEmail(conn, {
        dedupeKey: `preorder:${p.preorderId}:${Date.now()}`,
        to: p.email,
        subject: `"${title}" đã có hàng, mời bạn đặt mua`,
        body: `Xin chào ${p.fullName},\n\nCuốn "${title}" bạn đăng ký đặt trước vừa có hàng. Bạn được báo trước ${p.quantity} cuốn trong ${hours} giờ tới, sau đó lượt này nhường cho người đăng ký kế tiếp. Hàng chưa được giữ riêng và có thể hết nhanh, bạn hãy đặt đơn sớm để giữ chỗ.`,
      });
      await pushToCustomer(conn, p.customerId, {
        type: 'PREORDER_AVAILABLE',
        title: `"${title}" đã có hàng, mời bạn đặt mua`,
        body: `Bạn được báo trước ${p.quantity} cuốn, hãy đặt sớm trong ${hours} giờ tới vì hàng chưa được giữ riêng.`,
        refType: 'EDITION',
        refId: editionId,
        dedupeKey: `preorder:${p.preorderId}:${Date.now()}`,
      });
      left -= p.quantity;
      sent++;
    }
    return sent;
  });
}

export async function notifyPreorders() {
  if (!(await isOn('PREORDER_ENABLED'))) return { sent: 0 };
  await query(
    `UPDATE Preorder p SET p.status = 'FULFILLED' WHERE p.status = 'NOTIFIED' AND EXISTS (
       SELECT 1 FROM Orders o JOIN OrderItem oi ON oi.orderId = o.orderId
        WHERE o.customerId = p.customerId AND oi.editionId = p.editionId AND o.createdAt >= p.notifiedAt AND o.orderStatus NOT IN ('CANCELLED','EXPIRED'))`,
  );
  await query(`UPDATE Preorder SET status = 'EXPIRED' WHERE status = 'NOTIFIED' AND expiresAt < NOW()`);
  const hours = await getInt('PREORDER_PRIORITY_HOURS');
  const eds = await query(
    `SELECT DISTINCT p.editionId, w.title FROM Preorder p JOIN Edition e ON e.editionId = p.editionId JOIN Work w ON w.workId = e.workId JOIN Inventory i ON i.editionId = e.editionId
      WHERE p.status = 'WAITING' AND e.businessStatus = 'ON_SALE' AND i.qtyAvailable > 0`,
  );
  let sent = 0;
  for (const e of eds) sent += await allocate(e.editionId, e.title, hours);
  return { sent };
}
