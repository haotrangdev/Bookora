import PQueue from 'p-queue';
import { query } from '../../db.js';
import { getInt } from '../../lib/params.js';
import { overdueDebts } from '../supplier/index.js';

const LIMIT = 20;
const OPEN_EXC = `status IN ('OPEN','IN_PROGRESS')`;

const GROUPS = {
  exceptions: {
    from: `ExceptionItem WHERE ${OPEN_EXC}`,
    cols: 'exceptionId AS id, type, detail, dueAt',
    order: 'dueAt',
    path: (r) => `/admin/exceptions/${r.id}`,
  },
  returns: {
    from: `ReturnRequest r JOIN Orders o ON o.orderId = r.orderId WHERE r.status = 'PENDING'`,
    cols: 'r.returnId AS id, o.orderCode AS code, r.reason, r.createdAt',
    order: 'r.createdAt',
    path: (r) => `/staff/returns/${r.id}`,
  },
  refunds: {
    from: `Refund WHERE status = 'AWAITING_TRANSFER'`,
    cols: 'refundId AS id, refundCode AS code, source, amount, createdAt',
    order: 'createdAt',
    path: (r) => `/admin/refunds/${r.id}`,
  },
  packing: {
    from: `Orders WHERE orderStatus IN ('CONFIRMED','PACKING')`,
    cols: 'orderId AS id, orderCode AS code, totalAmount, confirmedAt',
    order: 'confirmedAt',
    path: (r) => `/staff/orders/${r.id}`,
  },
  draftVouchers: {
    from: `ImportVoucher WHERE status = 'DRAFT'`,
    cols: 'voucherId AS id, voucherCode AS code, importDate',
    order: 'createdAt',
    path: (r) => `/import-vouchers/${r.id}`,
  },
  lowStock: {
    from: `Inventory i JOIN Edition e ON e.editionId = i.editionId JOIN Work w ON w.workId = e.workId WHERE i.qtyAvailable < i.minStockLevel`,
    cols: 'e.editionId AS id, e.isbn, w.title, i.qtyAvailable, i.minStockLevel',
    order: 'i.qtyAvailable - i.minStockLevel',
    path: (r) => `/inventory/${r.id}`,
  },
};

async function load({ from, cols, order, path }) {
  const [[{ count }], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS count FROM ${from}`),
    query(`SELECT ${cols} FROM ${from} ORDER BY ${order} LIMIT ${LIMIT}`),
  ]);
  return { count: Number(count), items: rows.map((r) => ({ ...r, path: path(r) })) };
}

export async function getTodo() {
  const queue = new PQueue({ concurrency: 3 });
  const entries = await Promise.all(Object.entries(GROUPS).map(([k, g]) => queue.add(async () => [k, await load(g)])));
  const out = Object.fromEntries(entries);
  const debts = await overdueDebts(LIMIT);
  out.debtOverdue = { count: debts.count, items: debts.items.map((i) => ({ ...i, path: `/import-vouchers/${i.id}` })) };
  const warn = Math.trunc(await getInt('COD_REMIT_WARN_DAYS'));
  out.codOverdue =
    warn > 0
      ? await load({
          from: `Shipment s JOIN Orders o ON o.orderId = s.orderId WHERE s.direction = 'FORWARD' AND s.status = 'DELIVERED' AND s.codAmount > 0 AND s.codRemitId IS NULL AND o.completedAt < NOW() - INTERVAL ${warn} DAY`,
          cols: 's.shipmentId AS id, o.orderCode AS code, s.codAmount, DATEDIFF(NOW(), o.completedAt) AS ageDays',
          order: 'o.completedAt',
          path: () => '/admin/reconcile/cod/outstanding',
        })
      : { count: 0, items: [] };
  return out;
}
