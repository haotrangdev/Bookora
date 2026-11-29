import { query, reportQuery } from '../../db.js';
import { bankTime, DAY_MS } from '../../utils/date.js';

const LEDGER = `
SELECT 'ORDER' AS source, t.providerTxnId, t.amount, t.status, COALESCE(t.bankTxnAt, t.createdAt) AS txnAt, t.transferContent AS content, o.orderCode AS refCode
  FROM PaymentTransaction t LEFT JOIN Orders o ON o.orderId = t.orderId WHERE t.provider = 'SEPAY'`;

const vnDay = (ymd) => new Date(`${ymd}T00:00:00+07:00`);
const state = (r) => (!r.refCode ? 'UNMATCHED' : r.status === 'REFUND_PENDING' ? 'REFUND' : 'APPLIED');
const shape = (r) => ({ ...r, amount: Number(r.amount), state: state(r) });

const ledgerBetween = async (start, end) =>
  (await reportQuery(`SELECT * FROM (${LEDGER}) x WHERE txnAt >= ? AND txnAt < ? ORDER BY txnAt`, [start, end])).map(shape);

export async function summary({ from, to }) {
  const rows = await ledgerBetween(vnDay(from), new Date(vnDay(to).getTime() + DAY_MS));
  const groups = {};
  for (const r of rows) {
    const g = (groups[`${r.source}:${r.state}`] ??= { source: r.source, state: r.state, count: 0, amount: 0 });
    g.count++;
    g.amount += r.amount;
  }
  const sum = (st) => rows.filter((r) => r.state === st).reduce((a, r) => a + r.amount, 0);
  return {
    from,
    to,
    received: sum('APPLIED') + sum('REFUND') + sum('UNMATCHED'),
    applied: sum('APPLIED'),
    refundDue: sum('REFUND'),
    unmatched: sum('UNMATCHED'),
    groups: Object.values(groups),
  };
}

export async function diffStatement({ transactions }) {
  const bank = new Map();
  for (const t of transactions) {
    if (t.transferType && t.transferType !== 'in') continue;
    const id = String(t.id);
    if (!bank.has(id))
      bank.set(id, {
        id,
        amount: Math.round(Number(t.transferAmount)),
        at: bankTime(t.transactionDate),
        content: String(t.content ?? t.description ?? ''),
        payload: t,
      });
  }
  const list = [...bank.values()];
  if (!list.length)
    return { from: null, to: null, bankCount: 0, bankTotal: 0, systemTotal: 0, matched: 0, amountMismatch: [], missingInSystem: [], systemOnly: [] };
  const times = list.map((b) => b.at.getTime());
  const from = new Date(Math.min(...times)),
    to = new Date(Math.max(...times));
  const ledger = await ledgerBetween(from, new Date(to.getTime() + 1000));
  const sys = new Map(ledger.map((r) => [String(r.providerTxnId), r]));
  const out = { amountMismatch: [], missingInSystem: [], matched: 0 };
  for (const b of list) {
    const r = sys.get(b.id);
    if (!r) out.missingInSystem.push(b);
    else if (r.amount !== b.amount) out.amountMismatch.push({ id: b.id, bankAmount: b.amount, systemAmount: r.amount, source: r.source, refCode: r.refCode });
    else out.matched++;
  }
  return {
    from,
    to,
    bankCount: list.length,
    bankTotal: list.reduce((a, b) => a + b.amount, 0),
    systemTotal: ledger.reduce((a, r) => a + r.amount, 0),
    ...out,
    systemOnly: ledger
      .filter((r) => !bank.has(String(r.providerTxnId)))
      .map(({ providerTxnId, source, amount, state, refCode, txnAt }) => ({ id: providerTxnId, source, amount, state, refCode, at: txnAt })),
  };
}

export const compareStatement = async (body) => {
  const d = await diffStatement(body);
  return { ...d, missingInSystem: d.missingInSystem.map(({ payload: _p, ...b }) => b) };
};

const LIMIT = 200;
export async function anomalies() {
  const [orderMismatch, unmatched, refundBacklog] = await Promise.all([
    query(
      `SELECT o.orderId, o.orderCode, o.totalAmount, COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.amount END), 0) AS received
         FROM Orders o LEFT JOIN PaymentTransaction t ON t.orderId = o.orderId AND t.provider = 'SEPAY'
        WHERE o.paymentMethod = 'SEPAY' AND o.paymentStatus = 'PAID' GROUP BY o.orderId HAVING received < o.totalAmount LIMIT ${LIMIT}`,
    ),
    query(`SELECT * FROM (${LEDGER}) x WHERE refCode IS NULL ORDER BY txnAt DESC LIMIT ${LIMIT}`),
    query(`SELECT status, source, COUNT(*) AS count, SUM(amount) AS amount FROM Refund WHERE status NOT IN ('TRANSFERRED','REFUNDED') GROUP BY status, source`),
  ]);
  const issues = { orderMismatch, unmatched: unmatched.map(shape) };
  return {
    ok: Object.values(issues).every((l) => l.length === 0),
    counts: Object.fromEntries(Object.entries(issues).map(([k, v]) => [k, v.length])),
    ...issues,
    refundBacklog: refundBacklog.map((r) => ({ ...r, count: Number(r.count), amount: Number(r.amount) })),
  };
}
