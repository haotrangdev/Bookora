import { query, withTx } from '../../db.js';
import { uuid, randomOrderCode } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { getInt } from '../../lib/params.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { touchAddress, addressSnapshot } from '../address/index.js';
import { allocateDiscounts } from './allocate.js';
import { claimDiscountCode, recordDiscountUsage, releaseDiscountCode } from '../discount/index.js';
import { buildQuote, applyFreeShipping } from './quote.service.js';
import { ownerWhere } from '../cart/index.js';
import { cancelWaybill, updateWaybill, scheduleShipment } from '../shipment/index.js';
import { createRefund, refundAmountForOrder } from '../refund/index.js';
import { applyPromotions, assertPromotionQuota } from '../promotion/index.js';
import { getOrder } from './order.query.js';
import { sendOrderCreatedEmail, sendOrderClosedEmail } from './order.notify.js';
import { BUSINESS_STATUS, PAYMENT_STATUS, PAYMENT_METHOD, ORDER_STATUS, SHIPPING_STATUS, FULFILLMENT } from '../../constants.js';
import { MINUTE_MS } from '../../utils/date.js';
import { logger } from '../../lib/logger.js';

const CANCELLABLE_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKING'];
const SHIPPED_STATUSES = ['DELIVERING', 'DELIVERED', 'FAILED', 'RETURNING', 'RETURNED', 'LOST', 'DAMAGED'];

async function restoreReservation(conn, orderId) {
  const [res] = await conn.query('UPDATE Orders SET stockRestoredAt = NOW() WHERE orderId = ? AND stockRestoredAt IS NULL', [orderId]);
  if (res.affectedRows !== 1) return false;
  const items = await query('SELECT editionId, quantity FROM OrderItem WHERE orderId = ? ORDER BY editionId', [orderId], conn);
  for (const it of items) {
    await query('UPDATE Inventory SET qtyReserved = GREATEST(qtyReserved - ?, 0) WHERE editionId = ?', [it.quantity, it.editionId], conn);
  }
  return true;
}

const findByIdempotencyKey = async (customerId, key, conn) =>
  (await query('SELECT orderId FROM Orders WHERE customerId = ? AND idempotencyKey = ?', [customerId, key], conn))[0];

async function lockStock(conn, ids) {
  const inv = await query('SELECT editionId, qtyOnHand, qtyReserved FROM Inventory WHERE editionId IN (?) ORDER BY editionId FOR UPDATE', [ids], conn);
  return new Map(inv.map((r) => [r.editionId, r]));
}

async function assertCartMatchesQuote(conn, owner, quote) {
  const [cond, val] = ownerWhere(owner);
  const rows = await query(
    `SELECT ci.editionId, ci.quantity, e.listPrice, e.salePrice, e.businessStatus
       FROM CartItem ci JOIN Edition e ON e.editionId = ci.editionId WHERE ${cond}`,
    [val],
    conn,
  );
  const cur = new Map(rows.map((r) => [r.editionId, r]));
  const same =
    cur.size === quote.items.length &&
    quote.items.every((q) => {
      const c = cur.get(q.editionId);
      return c && c.businessStatus === BUSINESS_STATUS.ON_SALE && c.quantity === q.quantity && (c.salePrice ?? c.listPrice) === q.unitPrice;
    });
  if (!same) throw conflict('Giỏ hàng hoặc giá đã thay đổi, vui lòng kiểm tra lại', 'QUOTE_CHANGED');
}

function assertStockAvailable(items, stock) {
  for (const q of items) {
    const s = stock.get(q.editionId);
    const available = s ? s.qtyOnHand - s.qtyReserved : 0;
    if (q.quantity > available) throw conflict(`"${q.title}" chỉ còn ${available} cuốn`, 'INSUFFICIENT_STOCK', { editionId: q.editionId, available });
  }
}

async function claimQuoteDiscount(conn, customerId, quote) {
  if (!quote.discount) return null;
  const discount = await claimDiscountCode(conn, {
    code: quote.discount.code,
    customerId,
    phone: quote.address?.phone,
    lines: quote.items.map(({ editionId, quantity, unitPrice, listPrice }) => ({ editionId, quantity, unitPrice, listPrice })),
  });
  if (discount.amount !== quote.discountAmount) throw conflict('Mức giảm giá đã thay đổi, vui lòng kiểm tra lại', 'QUOTE_CHANGED');
  return discount;
}

async function claimQuoteShipCode(conn, customerId, quote, shippingFee) {
  if (!quote.shipDiscount) return null;
  const r = await claimDiscountCode(conn, {
    code: quote.shipDiscount.code,
    customerId,
    kind: 'SHIP',
    shippingFee,
    phone: quote.address?.phone,
    lines: quote.items.map(({ editionId, quantity, unitPrice, listPrice }) => ({ editionId, quantity, unitPrice, listPrice })),
  });
  if (r.amount !== quote.shipDiscountAmount) throw conflict('Mức giảm phí vận chuyển đã thay đổi, vui lòng kiểm tra lại', 'QUOTE_CHANGED');
  return r;
}

async function insertOrder(
  conn,
  { customerId, d, online, pickup, snapshot, discount, shipDiscount, subtotal, discountAmount, comboAmount = 0, shippingFee, totalAmount, paymentExpiresAt },
) {
  const orderId = uuid();
  for (let attempt = 0; ; attempt++) {
    const orderCode = randomOrderCode();
    try {
      await query(
        `INSERT INTO Orders (orderId, orderCode, customerId, orderStatus, paymentStatus, shippingStatus, subtotal, discountAmount, shippingFee, totalAmount,
                             paymentMethod, fulfillment, discountCodeId, shipDiscountCodeId, shipDiscountAmount, shippingAddressSnapshot, note, idempotencyKey, paymentExpiresAt, confirmedAt)
         VALUES (?,?,?,?, 'UNPAID', 'NOT_CREATED', ?,?,?,?, ?,?,?,?,?,?,?,?,?, ${online ? 'NULL' : 'NOW()'})`,
        [
          orderId,
          orderCode,
          customerId,
          online ? ORDER_STATUS.PENDING_PAYMENT : ORDER_STATUS.CONFIRMED,
          subtotal,
          discountAmount + comboAmount,
          shippingFee,
          totalAmount,
          d.paymentMethod,
          pickup ? 'PICKUP' : 'SHIP',
          discount?.discountCodeId ?? null,
          shipDiscount?.discountCodeId ?? null,
          shipDiscount?.amount ?? 0,
          JSON.stringify(snapshot),
          d.note ?? null,
          d.idempotencyKey,
          paymentExpiresAt,
        ],
        conn,
      );
      return { orderId, orderCode };
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY' && /uq_order_code/.test(e.message) && attempt < 4) continue;
      throw e;
    }
  }
}

async function insertOrderItems(conn, orderId, items, discounts) {
  const shares = allocateDiscounts(items, discounts);
  const promo = new Map(
    (
      await query(
        'SELECT editionId, salePromotionId, salePrice FROM Edition WHERE editionId IN (?) AND salePromotionId IS NOT NULL',
        [items.map((q) => q.editionId)],
        conn,
      )
    ).map((r) => [r.editionId, r]),
  );
  const vat = new Map(
    (await query('SELECT editionId, vatRate FROM Edition WHERE editionId IN (?)', [items.map((q) => q.editionId)], conn)).map((r) => [r.editionId, r.vatRate]),
  );
  const promoOf = (q) => (promo.get(q.editionId)?.salePrice === q.unitPrice ? promo.get(q.editionId).salePromotionId : null);
  await query(
    'INSERT INTO OrderItem (orderItemId, orderId, editionId, quantity, unitPrice, lineTotal, vatRate, discountAllocated, promotionId, giftRuleId) VALUES ?',
    [
      items.map((q, i) => [
        uuid(),
        orderId,
        q.editionId,
        q.quantity,
        q.unitPrice,
        q.lineTotal,
        vat.get(q.editionId) ?? null,
        shares[i],
        q.giftRuleId ? null : promoOf(q),
        q.giftRuleId ?? null,
      ]),
    ],
    conn,
  );
  const ids = [...new Set(items.map(promoOf).filter(Boolean))];
  return ids.length ? (await query('SELECT 1 FROM Promotion WHERE promotionId IN (?) AND maxQty IS NOT NULL LIMIT 1', [ids], conn)).length > 0 : false;
}

async function lockAndCheckStock(conn, { owner, quote, physicalItems }) {
  const ids = quote.items.map((i) => i.editionId).sort();
  const giftIds = (quote.gifts ?? []).map((g) => g.editionId);
  const stock = await lockStock(conn, [...ids, ...giftIds].sort());
  await assertCartMatchesQuote(conn, owner, quote);
  assertStockAvailable(physicalItems, stock);
  await assertPromotionQuota(conn, quote.items);
  return { ids, stock };
}

function affordableGifts(quote, physicalItems, stock) {
  const free = new Map([...stock].map(([id, s]) => [id, s.qtyOnHand - s.qtyReserved]));
  for (const q of physicalItems) free.set(q.editionId, (free.get(q.editionId) ?? 0) - q.quantity);
  return (quote.gifts ?? []).filter((g) => {
    const left = free.get(g.editionId) ?? 0;
    if (left < g.quantity) return false;
    free.set(g.editionId, left - g.quantity);
    return true;
  });
}

async function priceOrder(conn, customerId, quote, expectedTotal) {
  const { subtotal, pickup } = quote;
  const comboAmount = quote.comboAmount ?? 0;
  const discount = await claimQuoteDiscount(conn, customerId, quote);
  const discountAmount = discount?.amount ?? 0;
  const baseShipping = pickup ? 0 : applyFreeShipping(subtotal - discountAmount - comboAmount, quote.ghnFee, quote.freeShippingThreshold);
  const shipDiscount = await claimQuoteShipCode(conn, customerId, quote, baseShipping);
  const shippingFee = baseShipping - (shipDiscount?.amount ?? 0);
  const totalAmount = subtotal - discountAmount - comboAmount + shippingFee;
  if (totalAmount !== expectedTotal) throw conflict('Giá hoặc phí vận chuyển đã thay đổi, vui lòng kiểm tra lại', 'QUOTE_CHANGED');
  return { discount, discountAmount, comboAmount, shipDiscount, shippingFee, totalAmount };
}

async function recordOrderBenefits(conn, { customerId, orderId, phone, discount, shipDiscount }) {
  if (discount) await recordDiscountUsage(conn, { discountCodeId: discount.discountCodeId, customerId, orderId, phone });
  if (shipDiscount) await recordDiscountUsage(conn, { discountCodeId: shipDiscount.discountCodeId, customerId, orderId, phone });
}

async function reserveStockAndClearCart(conn, { owner, ids, reserved, address }) {
  for (const q of reserved) {
    await query('UPDATE Inventory SET qtyReserved = qtyReserved + ? WHERE editionId = ?', [q.quantity, q.editionId], conn);
  }
  const [cartCond, cartVal] = ownerWhere(owner);
  await query(`DELETE ci FROM CartItem ci WHERE ${cartCond} AND ci.editionId IN (?)`, [cartVal, ids], conn);
  if (address?.addressId) await touchAddress(conn, address.addressId);
}

export async function createOrder(customerId, d, ctx = {}) {
  const owner = ctx.owner ?? { customerId };
  const replay = await findByIdempotencyKey(customerId, d.idempotencyKey);
  if (replay) return { order: await getOrder(replay.orderId, { customerId }), created: false };

  const quote = await buildQuote(customerId, d, ctx);
  const pm = quote.paymentMethods.find((m) => m.method === d.paymentMethod);
  if (!pm.available) throw unprocessable(pm.reason, pm.code);
  if (quote.total !== d.expectedTotal) {
    throw conflict('Giá hoặc phí vận chuyển đã thay đổi, vui lòng kiểm tra lại trước khi đặt', 'QUOTE_CHANGED', { quote });
  }
  const timeoutMin = await getInt('PAYMENT_TIMEOUT_MINUTES');
  const online = d.paymentMethod !== PAYMENT_METHOD.COD;
  const { pickup, subtotal } = quote;
  const physicalItems = quote.items;

  const result = await withTx(async (conn) => {
    await query('SELECT customerId FROM Customer WHERE customerId = ? FOR UPDATE', [customerId], conn);
    const again = await findByIdempotencyKey(customerId, d.idempotencyKey, conn);
    if (again) return { orderId: again.orderId, created: false };

    const { ids, stock } = await lockAndCheckStock(conn, { owner, quote, physicalItems });
    const gifts = affordableGifts(quote, physicalItems, stock);
    const price = await priceOrder(conn, customerId, quote, d.expectedTotal);
    const { discount, shipDiscount, discountAmount, comboAmount, shippingFee, totalAmount } = price;

    const a = quote.address;
    if (a) await query('UPDATE Customer SET phone = ? WHERE customerId = ? AND phone IS NULL', [a.phone, customerId], conn);
    const paymentExpiresAt = online ? new Date(Date.now() + timeoutMin * MINUTE_MS) : null;
    const { orderId, orderCode } = await insertOrder(conn, {
      customerId,
      d,
      online,
      pickup,
      snapshot: pickup ? {} : addressSnapshot(a),
      discount,
      shipDiscount,
      subtotal,
      discountAmount,
      comboAmount,
      shippingFee,
      totalAmount,
      paymentExpiresAt,
    });
    await recordOrderBenefits(conn, { customerId, orderId, phone: a?.phone, discount, shipDiscount });
    const capped = await insertOrderItems(conn, orderId, [...quote.items, ...gifts], {
      codeAmount: discountAmount,
      eligibleEditionIds: discount?.eligibleEditionIds,
      otherAmount: comboAmount,
    });
    await reserveStockAndClearCart(conn, { owner, ids, reserved: [...physicalItems, ...gifts], address: a });

    await sendOrderCreatedEmail(conn, {
      orderId,
      orderCode,
      customerId,
      address: a,
      subtotal,
      discountAmount: discountAmount + comboAmount,
      shippingFee,
      totalAmount,
      online,
      pickup,
      paymentMethod: d.paymentMethod,
      paymentExpiresAt,
      lookupUrl: ctx.lookupUrl?.(orderId),
    });
    return { orderId, created: true, capped };
  });
  if (result.capped) await applyPromotions().catch((e) => logger.error({ err: e, scope: 'promotion' }, 'apply'));
  if (result.created && !online && !pickup) scheduleShipment(result.orderId);
  return { order: await getOrder(result.orderId, { customerId }), created: result.created };
}

async function applyCancellation(conn, order, { status = 'CANCELLED', reason, shipmentCancelled = false }) {
  const refund = order.paymentStatus === PAYMENT_STATUS.PAID && Number(order.totalAmount) > 0;
  const paymentStatus = refund ? PAYMENT_STATUS.REFUND_PENDING : status === ORDER_STATUS.EXPIRED ? PAYMENT_STATUS.EXPIRED : order.paymentStatus;
  await query(
    `UPDATE Orders SET orderStatus = ?, paymentStatus = ?, cancelReason = ?, shippingStatus = ? WHERE orderId = ?`,
    [status, paymentStatus, reason ?? null, shipmentCancelled ? 'CANCELLED' : order.shippingStatus, order.orderId],
    conn,
  );
  if (refund) {
    const txn = await refundAmountForOrder(conn, order.orderId);
    await createRefund(conn, { order, transactionId: txn?.transactionId ?? null, source: 'CANCEL', amount: txn?.amount ?? order.totalAmount });
  }
  await restoreReservation(conn, order.orderId);
  await releaseDiscountCode(conn, order.orderId);
  await sendOrderClosedEmail(conn, { order, status, reason, refund });
  return { paymentStatus, refundPending: refund };
}

export async function cancelOrder(orderId, actor, reason) {
  const scope = actor.staff ? '' : 'AND customerId = ?';
  const [pre] = await query(`SELECT * FROM Orders WHERE orderId = ? ${scope}`, actor.staff ? [orderId] : [orderId, actor.customerId]);
  if (!pre) throw notFound('Không tìm thấy đơn hàng');
  assertCancellable(pre);

  const [ship] = await query(`SELECT shipmentId, ghnOrderCode, status, pickedUpAt FROM Shipment WHERE orderId = ? AND direction = 'FORWARD'`, [orderId]);
  if (ship && (ship.pickedUpAt || SHIPPED_STATUSES.includes(ship.status))) {
    throw conflict('Đơn hàng đã được giao cho đơn vị vận chuyển nên không thể hủy', 'ORDER_ALREADY_SHIPPED');
  }
  const toCancel = ship && ship.status !== SHIPPING_STATUS.CANCELLED ? ship : null;
  if (toCancel?.ghnOrderCode) await cancelWaybill(toCancel.ghnOrderCode, orderId);

  return withTx(async (conn) => {
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [orderId], conn);
    assertCancellable(o);
    const [now] = await query(
      `SELECT shipmentId, ghnOrderCode, status, pickedUpAt FROM Shipment WHERE orderId = ? AND direction = 'FORWARD' FOR UPDATE`,
      [orderId],
      conn,
    );
    if (now && now.status !== SHIPPING_STATUS.CANCELLED) {
      if (now.pickedUpAt || SHIPPED_STATUSES.includes(now.status))
        throw conflict('Đơn hàng đã được giao cho đơn vị vận chuyển nên không thể hủy', 'ORDER_ALREADY_SHIPPED');
      if (now.ghnOrderCode && now.ghnOrderCode !== toCancel?.ghnOrderCode) {
        throw conflict('Vận đơn vừa được tạo, vui lòng thử hủy lại', 'SHIPMENT_CHANGED');
      }
      await query(`UPDATE Shipment SET status = 'CANCELLED' WHERE shipmentId = ?`, [now.shipmentId], conn);
    }
    const shipmentCancelled = !!now && now.status !== SHIPPING_STATUS.CANCELLED;
    const finalReason = reason ?? (actor.staff ? null : 'Khách hàng hủy đơn');
    const r = await applyCancellation(conn, o, { reason: finalReason, shipmentCancelled });
    if (actor.staff) {
      await audit(conn, {
        actorId: actor.accountId,
        action: 'CANCEL',
        entityType: 'ORDER',
        entityId: orderId,
        oldValue: { orderStatus: o.orderStatus, paymentStatus: o.paymentStatus },
        newValue: { orderStatus: 'CANCELLED', paymentStatus: r.paymentStatus },
        reason: finalReason,
      });
    }
    return { orderId, orderCode: o.orderCode, orderStatus: 'CANCELLED', paymentStatus: r.paymentStatus, refundPending: r.refundPending };
  });
}

const EDITABLE_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED'];
const forwardShipment = async (orderId, conn, lock = '') =>
  (await query(`SELECT ghnOrderCode, status, pickedUpAt FROM Shipment WHERE orderId = ? AND direction = 'FORWARD' ${lock}`, [orderId], conn))[0];

function assertAddressEditable(o, ship) {
  if (o.fulfillment === FULFILLMENT.PICKUP || !o.shippingAddressSnapshot?.detail)
    throw conflict('Đơn này không có địa chỉ giao hàng để sửa', 'ORDER_NO_ADDRESS');
  if (!EDITABLE_STATUSES.includes(o.orderStatus)) {
    throw conflict('Đơn đã vào đóng gói hoặc đã đóng, không thể sửa địa chỉ', 'ORDER_NOT_EDITABLE', { orderStatus: o.orderStatus });
  }
  if (ship && (ship.pickedUpAt || SHIPPED_STATUSES.includes(ship.status))) {
    throw conflict('Đơn hàng đã được giao cho đơn vị vận chuyển nên không thể sửa', 'ORDER_ALREADY_SHIPPED');
  }
}

export async function updateShippingAddress(orderId, actor, patch) {
  const scope = actor.staff ? '' : 'AND customerId = ?';
  const [pre] = await query(`SELECT * FROM Orders WHERE orderId = ? ${scope}`, actor.staff ? [orderId] : [orderId, actor.customerId]);
  if (!pre) throw notFound('Không tìm thấy đơn hàng');
  const ship = await forwardShipment(orderId);
  assertAddressEditable(pre, ship);
  if (ship?.ghnOrderCode) await updateWaybill(ship.ghnOrderCode, { ...pre.shippingAddressSnapshot, ...patch }, orderId);

  return withTx(async (conn) => {
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [orderId], conn);
    const now = await forwardShipment(orderId, conn, 'FOR UPDATE');
    assertAddressEditable(o, now);
    if ((now?.ghnOrderCode ?? null) !== (ship?.ghnOrderCode ?? null)) throw conflict('Vận đơn vừa được tạo, vui lòng thử lại', 'SHIPMENT_CHANGED');
    const shippingAddress = { ...o.shippingAddressSnapshot, ...patch };
    await query('UPDATE Orders SET shippingAddressSnapshot = ? WHERE orderId = ?', [JSON.stringify(shippingAddress), orderId], conn);
    await audit(conn, {
      actorId: actor.accountId ?? null,
      action: 'UPDATE_ADDRESS',
      entityType: 'ORDER',
      entityId: orderId,
      oldValue: o.shippingAddressSnapshot,
      newValue: shippingAddress,
      reason: actor.staff ? actor.reason : 'Khách sửa địa chỉ',
    });
    return { orderId, shippingAddress };
  });
}

function assertCancellable(o) {
  if (!CANCELLABLE_STATUSES.includes(o.orderStatus)) {
    throw conflict('Đơn hàng ở trạng thái hiện tại không thể hủy', 'ORDER_NOT_CANCELLABLE', { orderStatus: o.orderStatus });
  }
}

export async function expireUnpaidOrders() {
  const grace = await getInt('SEPAY_GRACE_MINUTES');
  const due = (paramSql) => `orderStatus = 'PENDING_PAYMENT' AND paymentExpiresAt IS NOT NULL
        AND paymentExpiresAt + INTERVAL (CASE WHEN paymentMethod = 'SEPAY' THEN ${paramSql} ELSE 0 END) MINUTE <= NOW()`;
  const rows = await query(`SELECT orderId FROM Orders WHERE ${due('?')} ORDER BY paymentExpiresAt LIMIT 200`, [grace]);
  let expired = 0;
  for (const { orderId } of rows) {
    try {
      const done = await withTx(async (conn) => {
        const [o] = await query(`SELECT * FROM Orders WHERE orderId = ? AND ${due('?')} FOR UPDATE`, [orderId, grace], conn);
        if (!o) return false;
        await applyCancellation(conn, o, { status: 'EXPIRED', reason: 'Quá hạn thanh toán' });
        return true;
      });
      if (done) expired++;
    } catch (e) {
      logger.error({ err: e, scope: 'job:expire-orders', orderId }, 'job:expire-orders');
    }
  }
  return { expired };
}

export async function cancelExpiredPickups() {
  const days = await getInt('PICKUP_HOLD_DAYS');
  if (!days) return { cancelled: 0 };
  const due = `fulfillment = 'PICKUP' AND orderStatus IN ('CONFIRMED','PACKING') AND COALESCE(pickupReadyAt, confirmedAt, createdAt) + INTERVAL ? DAY <= NOW()`;
  const rows = await query(`SELECT orderId FROM Orders WHERE ${due} ORDER BY createdAt LIMIT 200`, [days]);
  let cancelled = 0;
  for (const { orderId } of rows) {
    try {
      const done = await withTx(async (conn) => {
        const [o] = await query(`SELECT * FROM Orders WHERE orderId = ? AND ${due} FOR UPDATE`, [orderId, days], conn);
        if (!o) return false;
        await applyCancellation(conn, o, { reason: 'Quá hạn nhận hàng tại quầy' });
        return true;
      });
      if (done) cancelled++;
    } catch (e) {
      logger.error({ err: e, scope: 'job:pickup-expire', orderId }, 'job:pickup-expire');
    }
  }
  return { cancelled };
}
