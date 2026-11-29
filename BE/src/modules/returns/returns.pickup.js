import { query, withTx } from '../../db.js';
import { config } from '../../config.js';
import { ghnCall } from '../../lib/ghn.js';
import { getInt, isOn } from '../../lib/params.js';
import { uuid } from '../../utils/security.js';
import { buildPackage, loadPackageLines } from '../shipment/index.js';
import { cancelWaybill } from '../shipment/index.js';
import { logger } from '../../lib/logger.js';
import { FULFILLMENT } from '../../constants.js';

const SHOP_FAULT = ['DEFECT', 'WRONG_ITEM', 'DAMAGED_IN_TRANSIT', 'MISSING_ITEM'];
const DIR = `direction = 'RETURN_PICKUP'`;
const warehouse = () => config.ghn.returnTo;
const configured = () => !!config.ghn.token && Object.values(warehouse()).every(Boolean);

export const schedulePickup = (returnId) => {
  if (config.ghn.autoCreate)
    setImmediate(() => ensurePickup(returnId).catch((e) => logger.error({ err: e, scope: 'return-pickup', returnId }, 'return-pickup')));
};

async function buildBody(order, returnId, clientCode) {
  const a = order.shippingAddressSnapshot;
  const w = warehouse();
  const items = await query(
    `SELECT ri.quantity, w.title, e.editionId, e.weightGram, e.lengthMm, e.widthMm, e.heightMm
       FROM ReturnItem ri JOIN OrderItem oi ON oi.orderItemId = ri.orderItemId JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId
      WHERE ri.returnId = ? ORDER BY oi.orderItemId`,
    [returnId],
  );
  return {
    payment_type_id: 1,
    required_note: 'CHOXEMHANGKHONGTHU',
    client_order_code: clientCode,
    from_name: a.receiverName,
    from_phone: a.phone,
    from_address: [a.detail, a.ward, a.district, a.province].filter(Boolean).join(', '),
    from_ward_name: a.ward,
    from_district_name: a.district,
    from_province_name: a.province,
    to_name: w.name,
    to_phone: w.phone,
    to_address: w.address,
    to_ward_name: w.wardName,
    to_district_name: w.districtName,
    to_province_name: w.provinceName,
    cod_amount: 0,
    content: `Sách đổi trả đơn ${order.orderCode}`,
    ...buildPackage(await loadPackageLines(items), await getInt('DEFAULT_PACKAGING_WEIGHT_GRAM')),
    insurance_value: 0,
    service_type_id: config.ghn.serviceTypeId,
    items: items.map((i) => ({ name: i.title.slice(0, 200), quantity: i.quantity, weight: i.weightGram })),
  };
}

export async function ensurePickup(returnId) {
  const claimed = await withTx(async (conn) => {
    const [r] = await query('SELECT * FROM ReturnRequest WHERE returnId = ? FOR UPDATE', [returnId], conn);
    if (!r || r.status !== 'APPROVED' || !SHOP_FAULT.includes(r.reason) || !configured() || !(await isOn('RETURN_PICKUP_ENABLED'))) return null;
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ?', [r.orderId], conn);
    if (o.fulfillment === FULFILLMENT.PICKUP || o.shippingAddressSnapshot?.ghnDistrictId == null) return null;
    await query(
      `INSERT IGNORE INTO Shipment (shipmentId, orderId, direction, status, codAmount) VALUES (?,?, 'RETURN_PICKUP', 'CREATED', 0)`,
      [uuid(), r.orderId],
      conn,
    );
    const [prev] = await query(`SELECT lastSyncAt FROM Shipment WHERE orderId = ? AND ${DIR} FOR UPDATE`, [r.orderId], conn);
    const res = await query(
      `UPDATE Shipment SET lastSyncAt = NOW() WHERE orderId = ? AND ${DIR} AND ghnOrderCode IS NULL AND status = 'CREATED' AND (lastSyncAt IS NULL OR lastSyncAt < NOW() - INTERVAL 1 MINUTE)`,
      [r.orderId],
      conn,
    );
    return res.affectedRows === 1 ? { order: o, recover: prev?.lastSyncAt != null } : null;
  });
  if (!claimed) return { created: false };
  const { order, recover } = claimed;
  const clientCode = `${order.orderCode}-RT`;
  let data;
  try {
    const found = recover
      ? await ghnCall('/v2/shipping-order/detail-by-client-code', { method: 'GET', params: { client_order_code: clientCode }, referenceId: returnId }).catch(
          () => null,
        )
      : null;
    data = found?.order_code
      ? { order_code: found.order_code, total_fee: found.total_fee }
      : await ghnCall('/v2/shipping-order/create', {
          headers: { ShopId: String(config.ghn.shopId) },
          body: await buildBody(order, returnId, clientCode),
          referenceId: returnId,
        });
  } catch (e) {
    return { created: false, error: e.message };
  }
  const code = data?.order_code;
  if (!code) return { created: false, error: 'GHN không trả về mã vận đơn' };
  const fee = Number.isFinite(Number(data.total_fee)) ? Math.round(Number(data.total_fee)) : null;
  const ok = await withTx(async (conn) => {
    const [r] = await query('SELECT status FROM ReturnRequest WHERE returnId = ? FOR UPDATE', [returnId], conn);
    if (r?.status !== 'APPROVED') {
      await query(
        `UPDATE Shipment SET status = 'CANCELLED' WHERE orderId = ? AND ${DIR} AND ghnOrderCode IS NULL AND status = 'CREATED'`,
        [order.orderId],
        conn,
      );
      return false;
    }
    const res = await query(
      `UPDATE Shipment SET ghnOrderCode = ?, status = 'WAITING_PICKUP', shippingFee = ? WHERE orderId = ? AND ${DIR} AND status = 'CREATED'`,
      [code, fee, order.orderId],
      conn,
    );
    return res.affectedRows === 1;
  });
  if (!ok) await cancelWaybill(code, returnId).catch((e) => logger.error({ err: e, scope: 'return-pickup', code }, 'không hủy được vận đơn mồ côi'));
  return { created: ok, ghnOrderCode: code };
}

export async function cancelPickup(returnId) {
  const [s] = await query(
    `SELECT s.shipmentId, s.ghnOrderCode, s.status, s.orderId FROM Shipment s JOIN ReturnRequest r ON r.orderId = s.orderId WHERE r.returnId = ? AND s.${DIR}`,
    [returnId],
  );
  if (!s || ['DELIVERED', 'CANCELLED'].includes(s.status)) return;
  if (s.ghnOrderCode) await cancelWaybill(s.ghnOrderCode, returnId);
  await query(`UPDATE Shipment SET status = 'CANCELLED' WHERE shipmentId = ?`, [s.shipmentId]);
}

export async function retryPendingPickups() {
  const rows = await query(
    `SELECT r.returnId FROM ReturnRequest r LEFT JOIN Shipment s ON s.orderId = r.orderId AND s.${DIR}
      WHERE r.status = 'APPROVED' AND r.reason IN (?) AND (s.shipmentId IS NULL OR (s.ghnOrderCode IS NULL AND s.status = 'CREATED')) ORDER BY r.inspectedAt LIMIT 50`,
    [SHOP_FAULT],
  );
  for (const r of rows)
    await ensurePickup(r.returnId).catch((e) => logger.error({ err: e, scope: 'job:return-pickup', returnId: r.returnId }, 'job:return-pickup'));
  return { tried: rows.length };
}

export const hasPickup = async (conn, orderId) =>
  !!(await query(`SELECT 1 FROM Shipment WHERE orderId = ? AND ${DIR} AND status <> 'CANCELLED'`, [orderId], conn))[0];
