import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { escapeLike, nameLike, foldD, accentPattern } from '../../utils/text.js';
import { AppError, notFound } from '../../utils/errors.js';
import { keyset, limitOffset, paged, sortBy } from '../../utils/pagination.js';
import { PAYMENT_METHOD, SHIPMENT_DIRECTION } from '../../constants.js';
import { COVER_SQL } from '../../utils/sql.js';

const CUSTOMER_PAGE = 10;
const STAFF_PAGE = 20;
const ORDER_SORT = {
  createdAt: 'o.createdAt',
  totalAmount: 'o.totalAmount',
  orderCode: 'o.orderCode',
  orderStatus: 'o.orderStatus',
  paymentStatus: 'o.paymentStatus',
  customerName: 'c.fullName',
};

const publicOrder = (o, staff) => {
  const { idempotencyKey, stockRestoredAt, discountReturnedAt, ...rest } = o;
  if (!staff) {
    delete rest.customerId;
    delete rest.customerName;
    delete rest.customerEmail;
  }
  return rest;
};

export async function getOrder(orderId, { customerId, staff = false } = {}, conn) {
  const [o] = await query(
    `SELECT o.*, dc.code AS discountCode, c.fullName AS customerName, a.email AS customerEmail
       FROM Orders o JOIN Customer c ON c.customerId = o.customerId JOIN Account a ON a.accountId = c.accountId
       LEFT JOIN DiscountCode dc ON dc.discountCodeId = o.discountCodeId
      WHERE o.orderId = ? ${customerId ? 'AND o.customerId = ?' : ''}`,
    customerId ? [orderId, customerId] : [orderId],
    conn,
  );
  if (!o) throw notFound('Không tìm thấy đơn hàng');
  const items = await query(
    `SELECT oi.orderItemId, oi.editionId, oi.quantity, oi.unitPrice, oi.lineTotal, oi.giftRuleId IS NOT NULL AS isGift, e.isbn, e.format, ${COVER_SQL} AS coverImageUrl, w.workId, w.title
       FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId
      WHERE oi.orderId = ? ORDER BY w.title, oi.orderItemId`,
    [orderId],
    conn,
  );
  const shipments = await query(
    `SELECT shipmentId, direction, status, ghnOrderCode, createdAt FROM Shipment WHERE orderId = ? ORDER BY createdAt`,
    [orderId],
    conn,
  );
  const events = shipments.length
    ? await query(
        'SELECT shipmentId, status, occurredAt FROM ShipmentEvent WHERE shipmentId IN (?) ORDER BY occurredAt',
        [shipments.map((x) => x.shipmentId)],
        conn,
      )
    : [];
  return {
    ...publicOrder(o, staff),
    items,
    shipments: shipments.map(({ shipmentId, ...x }) => ({
      ...x,
      events: events.filter((e) => e.shipmentId === shipmentId).map(({ status, occurredAt }) => ({ status, occurredAt })),
    })),
  };
}

export async function listMyOrders(customerId, { status, page }) {
  const where = ['o.customerId = ?'],
    params = [customerId];
  if (status) {
    where.push('o.orderStatus = ?');
    params.push(status);
  }
  const [[{ total }], items] = await Promise.all([
    query(`SELECT COUNT(*) AS total FROM Orders o WHERE ${where.join(' AND ')}`, params),
    query(
      `SELECT o.orderId, o.orderCode, o.orderStatus, o.paymentStatus, o.shippingStatus, o.paymentMethod, o.fulfillment, o.totalAmount, o.paymentExpiresAt, o.createdAt,
            (SELECT COALESCE(SUM(oi.quantity), 0) FROM OrderItem oi WHERE oi.orderId = o.orderId) AS itemCount,
            (SELECT w.title FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId
              WHERE oi.orderId = o.orderId ORDER BY oi.orderItemId LIMIT 1) AS firstTitle
       FROM Orders o WHERE ${where.join(' AND ')} ORDER BY o.createdAt DESC, o.orderId LIMIT ? OFFSET ?`,
      [...params, ...limitOffset(page, CUSTOMER_PAGE)],
    ),
  ]);
  return paged(items, total, page, CUSTOMER_PAGE);
}

const ci = (expr) => `CONVERT(${expr} USING utf8mb4) COLLATE utf8mb4_0900_ai_ci`;

export async function searchOrders({ from, to, q, status, paymentStatus, shippingStatus, page, pageSize = STAFF_PAGE, sort, cursor }) {
  const where = [],
    params = [];
  if (status) {
    where.push('o.orderStatus = ?');
    params.push(status);
  }
  if (paymentStatus) {
    where.push('o.paymentStatus = ?');
    params.push(paymentStatus);
  }
  if (shippingStatus) {
    where.push('o.shippingStatus = ?');
    params.push(shippingStatus);
  }
  if (q) {
    const like = `%${escapeLike(q)}%`;
    const name = nameLike(['c.fullName'], q);
    where.push(`(o.orderCode LIKE ? OR ${name.sql}
                 OR ${ci("JSON_UNQUOTE(JSON_EXTRACT(o.shippingAddressSnapshot, '$.phone'))")} LIKE ?
                 OR ${foldD(ci("JSON_UNQUOTE(JSON_EXTRACT(o.shippingAddressSnapshot, '$.receiverName'))"))} LIKE ?
                 OR EXISTS (SELECT 1 FROM Shipment s WHERE s.orderId = o.orderId AND s.ghnOrderCode LIKE ?))`);
    params.push(`%${escapeLike(q.toUpperCase())}%`, ...name.params, like, accentPattern(q), like);
  }
  const d = dayFilter('o.createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const ks = cursor === undefined ? null : keyset({ cursor, limit: pageSize, column: 'o.createdAt', id: 'o.orderId' });
  if (ks?.where) {
    where.push(ks.where);
    params.push(...ks.params);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const tbl = 'FROM Orders o JOIN Customer c ON c.customerId = o.customerId';
  const total = ks ? 0 : (await query(`SELECT COUNT(*) AS total ${tbl} ${w}`, params))[0].total;
  const items = await query(
    `SELECT o.orderId, o.orderCode, o.orderStatus, o.paymentStatus, o.shippingStatus, o.paymentMethod, o.fulfillment, o.totalAmount, o.createdAt, o.confirmedAt,
            c.fullName AS customerName,
            JSON_UNQUOTE(JSON_EXTRACT(o.shippingAddressSnapshot, '$.receiverName')) AS receiverName,
            JSON_UNQUOTE(JSON_EXTRACT(o.shippingAddressSnapshot, '$.phone')) AS receiverPhone,
            (SELECT s.ghnOrderCode FROM Shipment s WHERE s.orderId = o.orderId AND s.direction = 'FORWARD') AS ghnOrderCode
       ${tbl} ${w} ORDER BY ${ks ? ks.orderBy : sortBy(ORDER_SORT, sort, 'o.createdAt DESC, o.orderId')} LIMIT ? OFFSET ?`,
    [...params, ...(ks ? [ks.limit, 0] : limitOffset(page, pageSize))],
  );
  return ks ? ks.finish(items) : paged(items, total, page, pageSize);
}

export async function packingSlip(orderId) {
  const o = await getOrder(orderId, { staff: true });
  if (!['CONFIRMED', 'PACKING', 'COMPLETED'].includes(o.orderStatus)) {
    throw new AppError(409, 'ORDER_NOT_PACKABLE', 'Đơn hàng chưa được xác nhận nên chưa có phiếu đóng gói');
  }
  return {
    orderCode: o.orderCode,
    createdAt: o.createdAt,
    note: o.note,
    receiver: {
      name: o.shippingAddressSnapshot.receiverName,
      phone: o.shippingAddressSnapshot.phone,
      address: [o.shippingAddressSnapshot.detail, o.shippingAddressSnapshot.ward, o.shippingAddressSnapshot.district, o.shippingAddressSnapshot.province]
        .filter(Boolean)
        .join(', '),
    },
    items: o.items.map((i) => ({ isbn: i.isbn, title: i.title, quantity: i.quantity })),
    codAmount: o.paymentMethod === PAYMENT_METHOD.COD ? o.totalAmount : 0,
    ghnOrderCode: o.shipments.find((s) => s.direction === SHIPMENT_DIRECTION.FORWARD)?.ghnOrderCode ?? null,
  };
}
