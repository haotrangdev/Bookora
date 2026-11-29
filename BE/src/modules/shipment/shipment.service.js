import { setTimeout as sleep } from 'node:timers/promises';
import { query, withTx } from '../../db.js';
import { config } from '../../config.js';
import { uuid, safeEqual } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { getInt } from '../../lib/params.js';
import { ghnCall } from '../../lib/ghn.js';
import { notifyOrder } from '../../lib/notify.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { logIntegration } from '../../lib/integrationLog.js';
import { AppError, notFound, unauthorized } from '../../utils/errors.js';
import { buildPackage, loadPackageLines } from './package.js';
import { mapGhnStatus, shouldApply, TERMINAL } from './ghnStatus.js';
import { handleShipmentLoss } from './shipment.loss.js';
import { issueStock, complete } from './shipment.pickup.js';
import { logger } from '../../lib/logger.js';
import { FULFILLMENT, PAYMENT_METHOD, SHIPMENT_DIRECTION, SHIPPING_STATUS } from '../../constants.js';
import { raiseException } from '../../lib/exception.js';

const shopHeaders = () => ({ ShopId: String(config.ghn.shopId) });

async function retry(fn) {
  const delays = config.ghn.retryDelaysMs;
  for (let i = 0; ; i++) {
    try {
      return await fn(i);
    } catch (e) {
      if (i >= delays.length) throw e;
      await sleep(delays[i]);
    }
  }
}

export const cancelWaybill = (ghnOrderCode, orderId) =>
  retry(async () => {
    const res = await ghnCall('/v2/switch-status/cancel', {
      headers: shopHeaders(),
      body: { order_codes: [ghnOrderCode], reason_code: 'GHN-CANCEL-OTHER', reason: 'Cửa hàng hủy đơn' },
      referenceId: orderId,
    });
    if ((res ?? []).some((r) => r.result === false)) throw new AppError(409, 'GHN_CANCEL_REJECTED', 'GHN từ chối hủy vận đơn (trạng thái không cho hủy)');
    return res;
  });

export const updateWaybill = (ghnOrderCode, a, orderId) =>
  retry(() =>
    ghnCall('/v2/shipping-order/update', {
      headers: shopHeaders(),
      body: {
        order_code: ghnOrderCode,
        to_name: a.receiverName,
        to_phone: a.phone,
        to_address: [a.detail, a.ward, a.district, a.province].filter(Boolean).join(', '),
      },
      referenceId: orderId,
    }),
  );

export function scheduleShipment(orderId) {
  if (config.ghn.autoCreate) setImmediate(() => ensureShipment(orderId).catch((e) => logger.error({ err: e, scope: 'shipment', orderId }, 'shipment')));
}

async function buildCreateBody(order) {
  const a = order.shippingAddressSnapshot;
  const items = await query(
    `SELECT oi.editionId, oi.quantity, w.title, e.weightGram, e.lengthMm, e.widthMm, e.heightMm
       FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId WHERE oi.orderId = ? ORDER BY oi.orderItemId`,
    [order.orderId],
  );
  const pkg = buildPackage(await loadPackageLines(items), await getInt('DEFAULT_PACKAGING_WEIGHT_GRAM'));
  return {
    payment_type_id: 1,
    required_note: 'KHONGCHOXEMHANG',
    client_order_code: order.orderCode,
    to_name: a.receiverName,
    to_phone: a.phone,
    to_address: [a.detail, a.ward, a.district, a.province].filter(Boolean).join(', '),
    ...(a.ghnDistrictId == null
      ? { to_ward_name: a.ward, to_province_name: a.province, is_new_to_address: true }
      : {
          to_ward_code: a.ghnWardCode,
          to_district_id: a.ghnDistrictId,
          to_ward_name: a.ward,
          to_district_name: a.district,
          to_province_name: a.province,
          is_new_to_address: false,
        }),
    cod_amount: order.paymentMethod === PAYMENT_METHOD.COD ? order.totalAmount : 0,
    content: `Sách đơn ${order.orderCode}`,
    ...pkg,
    insurance_value: Math.min(order.subtotal, 5_000_000),
    service_type_id: config.ghn.serviceTypeId,
    items: items.map((i) => ({ name: i.title.slice(0, 200), quantity: i.quantity, weight: i.weightGram })),
  };
}

export async function ensureShipment(orderId) {
  const claimed = await withTx(async (conn) => {
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [orderId], conn);
    if (!o || o.fulfillment === FULFILLMENT.PICKUP || !['CONFIRMED', 'PACKING'].includes(o.orderStatus)) return null;
    await query(
      `INSERT IGNORE INTO Shipment (shipmentId, orderId, direction, status, codAmount) VALUES (?,?, 'FORWARD', 'CREATED', ?)`,
      [uuid(), orderId, o.paymentMethod === PAYMENT_METHOD.COD ? o.totalAmount : 0],
      conn,
    );
    const [prev] = await query(`SELECT lastSyncAt FROM Shipment WHERE orderId = ? AND direction = 'FORWARD' FOR UPDATE`, [orderId], conn);
    const res = await query(
      `UPDATE Shipment SET lastSyncAt = NOW() WHERE orderId = ? AND direction = 'FORWARD' AND ghnOrderCode IS NULL AND status = 'CREATED'
          AND (lastSyncAt IS NULL OR lastSyncAt < NOW() - INTERVAL 1 MINUTE)`,
      [orderId],
      conn,
    );
    return res.affectedRows === 1 ? { order: o, recover: prev?.lastSyncAt != null } : null;
  });
  if (!claimed) return { created: false };
  const { order: claimedOrder, recover } = claimed;

  const body = await buildCreateBody(claimedOrder);
  let data;
  try {
    data = await retry(async (attempt) => {
      if (attempt > 0 || recover) {
        const found = await ghnCall('/v2/shipping-order/detail-by-client-code', {
          method: 'GET',
          params: { client_order_code: claimedOrder.orderCode },
          referenceId: orderId,
        }).catch(() => null);
        if (found?.order_code && !['cancel', 'cancelled'].includes(String(found.status ?? '').toLowerCase()))
          return { order_code: found.order_code, total_fee: found.total_fee };
      }
      return ghnCall('/v2/shipping-order/create', { headers: shopHeaders(), body, referenceId: orderId });
    });
  } catch (e) {
    return { created: false, error: e.message };
  }

  const code = data?.order_code;
  if (!code) return { created: false, error: 'GHN không trả về mã vận đơn' };
  const ok = await withTx(async (conn) => {
    const [cur] = await query('SELECT orderStatus FROM Orders WHERE orderId = ? FOR UPDATE', [orderId], conn);
    if (!cur || !['CONFIRMED', 'PACKING'].includes(cur.orderStatus)) {
      await query(
        `UPDATE Shipment SET status = 'CANCELLED' WHERE orderId = ? AND direction = 'FORWARD' AND status = 'CREATED' AND ghnOrderCode IS NULL`,
        [orderId],
        conn,
      );
      return false;
    }
    const res = await query(
      `UPDATE Shipment SET ghnOrderCode = ?, status = 'WAITING_PICKUP', shippingFee = ? WHERE orderId = ? AND direction = 'FORWARD' AND status = 'CREATED'`,
      [code, Number.isFinite(Number(data.total_fee)) ? Math.round(Number(data.total_fee)) : null, orderId],
      conn,
    );
    if (res.affectedRows === 1)
      await query(`UPDATE Orders SET shippingStatus = 'WAITING_PICKUP' WHERE orderId = ? AND shippingStatus = 'NOT_CREATED'`, [orderId], conn);
    return res.affectedRows === 1;
  });
  if (!ok) await cancelWaybill(code, orderId).catch((e) => logger.error({ err: e, scope: 'shipment', code }, 'không hủy được vận đơn mồ côi'));
  return { created: ok, ghnOrderCode: code };
}

export async function retryPendingShipments() {
  const rows = await query(
    `SELECT o.orderId FROM Orders o LEFT JOIN Shipment s ON s.orderId = o.orderId AND s.direction = 'FORWARD'
      WHERE o.orderStatus IN ('CONFIRMED','PACKING') AND o.fulfillment = 'SHIP' AND (s.shipmentId IS NULL OR (s.ghnOrderCode IS NULL AND s.status = 'CREATED'))
      ORDER BY o.confirmedAt LIMIT 50`,
  );
  for (const r of rows) await ensureShipment(r.orderId).catch((e) => logger.error({ err: e, scope: 'job:shipments', orderId: r.orderId }, 'job:shipments'));
  return { tried: rows.length };
}

async function handover(conn, order, ship) {
  const res = await query('UPDATE Shipment SET pickedUpAt = NOW() WHERE shipmentId = ? AND pickedUpAt IS NULL', [ship.shipmentId], conn);
  if (res.affectedRows !== 1) return;
  if (order.stockRestoredAt) {
    await raiseException(conn, { type: 'GHN_CLAIM_FAILED', refType: 'ORDER', refId: order.orderId, detail: 'GHN lấy hàng của đơn đã hủy' });
    return;
  }
  await issueStock(conn, order);
}

export function ghnEventTime(detail, now = new Date()) {
  const log = Array.isArray(detail?.log) ? detail.log.filter((l) => l?.status === detail.status && l.updated_date) : [];
  const raw = log.length ? log[log.length - 1].updated_date : detail?.updated_date;
  const t = raw ? new Date(raw) : null;
  return t && !Number.isNaN(t.getTime()) && t.getTime() <= now.getTime() ? t : now;
}

async function handleExternalCancel(conn, order) {
  if (!['CONFIRMED', 'PACKING'].includes(order.orderStatus)) return;
  await raiseException(conn, {
    type: 'GHN_CANCELLED',
    refType: 'ORDER',
    refId: order.orderId,
    detail: `GHN đã hủy vận đơn của đơn ${order.orderCode} trong khi đơn còn đang xử lý`,
  });
  await audit(conn, { action: 'GHN_CANCELLED', entityType: 'ORDER', entityId: order.orderId, reason: 'GHN hủy vận đơn từ phía GHN' });
  const staff = await query(`SELECT accountId, email FROM Account WHERE role IN ('STAFF','ADMIN') AND status = 'ACTIVE'`, [], conn);
  for (const r of staff)
    await enqueueEmail(conn, {
      dedupeKey: `ghn-cancelled:${order.orderId}:${r.accountId}`,
      to: r.email,
      subject: `GHN đã hủy vận đơn của đơn ${order.orderCode}`,
      body: `Vận đơn GHN của đơn ${order.orderCode} bị hủy từ phía GHN nhưng đơn vẫn đang xử lý. Vui lòng kiểm tra và hủy đơn (hoàn tiền nếu đã thanh toán) hoặc xử lý với GHN.`,
    });
}

async function refreshReturnFee(shipmentId) {
  const [s] = await query(`SELECT ghnOrderCode FROM Shipment WHERE shipmentId = ? AND direction = 'FORWARD'`, [shipmentId]);
  if (!s?.ghnOrderCode) return;
  try {
    const d = await ghnCall('/v2/shipping-order/soc', {
      method: 'GET',
      params: { order_code: s.ghnOrderCode },
      headers: shopHeaders(),
      referenceId: shipmentId,
      log: false,
    });
    const fee = Math.round(Number(d?.detail?.return));
    if (fee > 0) await query('UPDATE Shipment SET returnFee = ? WHERE shipmentId = ?', [fee, shipmentId]);
  } catch (e) {
    logger.error({ err: e, scope: 'shipment', ghnOrderCode: s.ghnOrderCode }, 'không lấy được phí hoàn GHN');
  }
}

async function applyGhnStatus(shipmentId, ghnStatus, eventAt = new Date()) {
  const res = await applyGhnStatusTx(shipmentId, ghnStatus, eventAt);
  if (res.applied && !res.pickup && ['RETURNING', 'RETURNED'].includes(res.status)) await refreshReturnFee(shipmentId);
  return res;
}

async function flagPickupProblem(conn, orderId, status) {
  const [r] = await query(`SELECT returnId FROM ReturnRequest WHERE orderId = ? AND status = 'APPROVED'`, [orderId], conn);
  if (!r) return;
  await raiseException(conn, {
    type: 'RETURN_PICKUP_FAILED',
    refType: 'RETURN',
    refId: r.returnId,
    detail: `Vận đơn thu hồi sách đổi trả có vấn đề (GHN: ${status}) — liên hệ khách hẹn lại hoặc cho khách tự gửi`,
    skipIfOpen: true,
  });
}

async function applyGhnStatusTx(shipmentId, ghnStatus, eventAt) {
  const next = mapGhnStatus(ghnStatus);
  if (!next) return { applied: false, reason: 'UNKNOWN_STATUS' };
  return withTx(async (conn) => {
    const [pre] = await query('SELECT orderId FROM Shipment WHERE shipmentId = ?', [shipmentId], conn);
    if (!pre) throw notFound('Không tìm thấy vận đơn');
    const [order] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [pre.orderId], conn);
    const [ship] = await query('SELECT * FROM Shipment WHERE shipmentId = ? FOR UPDATE', [shipmentId], conn);
    await query(
      'INSERT IGNORE INTO ShipmentEvent (eventId, shipmentId, ghnStatus, status, occurredAt) VALUES (?,?,?,?,?)',
      [uuid(), shipmentId, String(ghnStatus).slice(0, 50), next, eventAt],
      conn,
    );
    if (!shouldApply({ current: ship.status, next, lastEventAt: ship.lastGhnEventAt, eventAt })) {
      await query('UPDATE Shipment SET lastSyncAt = NOW() WHERE shipmentId = ?', [shipmentId], conn);
      return { applied: false, reason: 'STALE' };
    }
    await query(
      'UPDATE Shipment SET status = ?, lastGhnStatus = ?, lastGhnEventAt = ?, lastSyncAt = NOW() WHERE shipmentId = ?',
      [next, String(ghnStatus).slice(0, 50), eventAt, shipmentId],
      conn,
    );
    if (ship.direction === SHIPMENT_DIRECTION.RETURN_PICKUP) {
      if (['FAILED', 'RETURNING', 'LOST', 'DAMAGED', 'CANCELLED'].includes(next)) await flagPickupProblem(conn, order.orderId, next);
      return { applied: true, status: next, pickup: true };
    }
    if (next !== ship.status || !ship.lastGhnEventAt) await query('UPDATE Orders SET shippingStatus = ? WHERE orderId = ?', [next, order.orderId], conn);
    if (ship.direction !== SHIPMENT_DIRECTION.FORWARD) return { applied: true, status: next };
    if (['RETURNING', 'RETURNED'].includes(next) && ship.returnFee == null && ship.shippingFee != null)
      await query('UPDATE Shipment SET returnFee = ROUND(shippingFee * ? / 100) WHERE shipmentId = ?', [await getInt('GHN_RETURN_FEE_PCT'), shipmentId], conn);

    if (['DELIVERING', 'FAILED', 'RETURNING', 'RETURNED', 'DELIVERED', 'LOST', 'DAMAGED'].includes(next)) await handover(conn, order, ship);
    if (next === SHIPPING_STATUS.DELIVERING) await notifyOrder(conn, order, 'DELIVERING');
    if (next === SHIPPING_STATUS.FAILED) await notifyOrder(conn, order, 'DELIVERY_FAILED', { dedupe: String(eventAt.getTime()) });
    if (next === SHIPPING_STATUS.RETURNING) await notifyOrder(conn, order, 'RETURNING');
    if (next === SHIPPING_STATUS.DELIVERED) await complete(conn, order);
    if (next === SHIPPING_STATUS.CANCELLED) await handleExternalCancel(conn, order);
    if (next === SHIPPING_STATUS.LOST || next === SHIPPING_STATUS.DAMAGED) await handleShipmentLoss(conn, order, next);
    if (next === SHIPPING_STATUS.RETURNED && ['CONFIRMED', 'PACKING'].includes(order.orderStatus))
      await query(`UPDATE Orders SET orderStatus='RETURNED' WHERE orderId=?`, [order.orderId], conn);
    return { applied: true, status: next };
  });
}

export async function handleGhnWebhook(token, body) {
  const rec = { provider: 'GHN', direction: 'IN', endpoint: 'POST /api/webhooks/ghn', request: JSON.stringify(body) };
  try {
    if (!config.ghn.webhookToken) throw new AppError(503, 'GHN_WEBHOOK_NOT_CONFIGURED', 'Chưa cấu hình GHN_WEBHOOK_TOKEN');
    if (!safeEqual(token, config.ghn.webhookToken)) throw unauthorized('Token webhook không hợp lệ', 'INVALID_WEBHOOK_TOKEN');
    const code = body?.OrderCode ?? body?.order_code;
    const status = body?.Status ?? body?.status;
    if (!code || !status) throw new AppError(400, 'BAD_PAYLOAD', 'Payload không hợp lệ');
    const t0 = body.Time ? new Date(body.Time) : new Date();
    const t = Number.isNaN(t0.getTime()) ? new Date() : t0;
    const [ship] = await query('SELECT shipmentId FROM Shipment WHERE ghnOrderCode = ?', [String(code)]);
    const r = ship ? await applyGhnStatus(ship.shipmentId, status, t) : { applied: false, reason: 'UNKNOWN_ORDER' };
    await logIntegration({ ...rec, response: JSON.stringify(r), status: 200, success: true, referenceId: ship?.shipmentId });
    return r;
  } catch (e) {
    await logIntegration({ ...rec, response: e.message, status: e.status ?? 500, success: false });
    throw e;
  }
}

export async function syncShipments() {
  const stale = await getInt('GHN_SYNC_STALE_MINUTES');
  const rows = await query(
    `SELECT shipmentId, ghnOrderCode FROM Shipment WHERE ghnOrderCode IS NOT NULL AND status NOT IN (${TERMINAL.map(() => '?').join(',')})
        AND (lastSyncAt IS NULL OR lastSyncAt < NOW() - INTERVAL ? MINUTE) ORDER BY lastSyncAt LIMIT 100`,
    [...TERMINAL, stale],
  );
  let synced = 0;
  for (const r of rows) {
    try {
      const d = await ghnCall('/v2/shipping-order/detail', {
        method: 'GET',
        params: { order_code: r.ghnOrderCode },
        referenceId: r.shipmentId,
        log: false,
      });
      if (d?.status) {
        await applyGhnStatus(r.shipmentId, d.status, ghnEventTime(d));
        synced++;
      }
    } catch (e) {
      logger.error({ err: e, scope: 'job:ghn-sync', ghnOrderCode: r.ghnOrderCode }, 'job:ghn-sync');
    }
  }
  return { synced };
}
