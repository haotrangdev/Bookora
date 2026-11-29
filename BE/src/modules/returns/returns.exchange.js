import { query } from '../../db.js';
import { uuid, randomOrderCode } from '../../utils/security.js';
import { conflict } from '../../utils/errors.js';

async function insertExchangeOrder(conn, o, returnId) {
  const orderId = uuid();
  for (let attempt = 0; ; attempt++) {
    const orderCode = randomOrderCode();
    try {
      await query(
        `INSERT INTO Orders (orderId, orderCode, customerId, orderStatus, paymentStatus, shippingStatus, subtotal, discountAmount, shippingFee, totalAmount,
                             paymentMethod, fulfillment, shippingAddressSnapshot, note, idempotencyKey, confirmedAt)
         VALUES (?,?,?, 'CONFIRMED', 'PAID', 'NOT_CREATED', 0,0,0,0, 'SEPAY',?,?,?,?, NOW())`,
        [
          orderId,
          orderCode,
          o.customerId,
          o.fulfillment,
          JSON.stringify(o.shippingAddressSnapshot ?? {}),
          `Đổi sách cho đơn ${o.orderCode}`,
          `exchange:${returnId}`,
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

export async function createExchangeOrder(conn, o, returnId, lines) {
  const ids = lines.map((l) => l.editionId).sort();
  const stock = new Map(
    (await query('SELECT editionId, qtyOnHand, qtyReserved FROM Inventory WHERE editionId IN (?) ORDER BY editionId FOR UPDATE', [ids], conn)).map((r) => [
      r.editionId,
      r,
    ]),
  );
  for (const l of lines) {
    const s = stock.get(l.editionId);
    const available = s ? s.qtyOnHand - s.qtyReserved : 0;
    if (l.quantity > available)
      throw conflict('Không đủ sách để đổi, hãy chuyển sang hoàn tiền', 'EXCHANGE_OUT_OF_STOCK', { editionId: l.editionId, available });
  }
  const ex = await insertExchangeOrder(conn, o, returnId);
  for (const l of lines) {
    await query(
      'INSERT INTO OrderItem (orderItemId, orderId, editionId, quantity, unitPrice, lineTotal, discountAllocated, vatRate) SELECT ?, ?, editionId, ?, 0, 0, 0, vatRate FROM Edition WHERE editionId = ?',
      [uuid(), ex.orderId, l.quantity, l.editionId],
      conn,
    );
    await query('UPDATE Inventory SET qtyReserved = qtyReserved + ? WHERE editionId = ?', [l.quantity, l.editionId], conn);
  }
  await query('UPDATE ReturnRequest SET exchangeOrderId = ? WHERE returnId = ?', [ex.orderId, returnId], conn);
  return ex;
}
