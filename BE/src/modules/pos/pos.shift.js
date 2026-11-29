import { query, reportQuery, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound, forbidden, unprocessable } from '../../utils/errors.js';
import { uuid } from '../../utils/security.js';
import { range } from '../../utils/date.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { ROLE, SHIFT_STATUS } from '../../constants.js';

const METHODS = ['CASH', 'TRANSFER', 'CARD'];

const SOLD = `(s.status = 'COMPLETED' OR (s.status = 'VOIDED' AND s.voidedShiftId <> s.shiftId))`;

async function totals(shiftId, conn) {
  const [{ sales }] = await query(`SELECT COUNT(*) AS sales FROM PosSale s WHERE s.shiftId = ? AND ${SOLD}`, [shiftId], conn);
  const paid = await query(
    `SELECT p.method, SUM(p.amount) AS amount FROM PosSale s JOIN PosSalePayment p ON p.saleId = s.saleId WHERE s.shiftId = ? AND ${SOLD} GROUP BY p.method`,
    [shiftId],
    conn,
  );
  const [r] = await query(
    `SELECT
       (SELECT COALESCE(SUM(totalAmount), 0) FROM PosSale WHERE voidedShiftId = ? AND shiftId <> ?)
       + (SELECT COALESCE(SUM(amount), 0) FROM PosSaleReturn WHERE shiftId = ?) AS refundTotal,
       (SELECT COALESCE(SUM(p.amount), 0) FROM PosSale s JOIN PosSalePayment p ON p.saleId = s.saleId AND p.method = 'CASH' WHERE s.voidedShiftId = ? AND s.shiftId <> ?)
       + (SELECT COALESCE(SUM(cashAmount), 0) FROM PosSaleReturn WHERE shiftId = ?) AS refundCash`,
    [shiftId, shiftId, shiftId, shiftId, shiftId, shiftId],
    conn,
  );
  const by = Object.fromEntries(METHODS.map((m) => [m, 0]));
  for (const p of paid) by[p.method] = p.amount;
  return { sales, cash: by.CASH, transfer: by.TRANSFER, card: by.CARD, refundCash: Number(r.refundCash), refundTotal: Number(r.refundTotal) };
}

async function withTotals(shift, conn) {
  const t = await totals(shift.shiftId, conn);
  const { openStaffId, ...s } = shift;
  return { ...s, totals: t, expectedCash: shift.status === SHIFT_STATUS.OPEN ? shift.openingCash + t.cash - t.refundCash : shift.expectedCash };
}

const openShiftOf = async (staffId, conn, lock) => {
  const [s] = await query(`SELECT * FROM PosShift WHERE staffId = ? AND status = 'OPEN' ${lock ? 'FOR SHARE' : ''}`, [staffId], conn);
  return s ?? null;
};

export async function requireOpenShift(actor, conn) {
  const s = await openShiftOf(actor.staffId, conn, true);
  if (!s) throw unprocessable('Chưa mở ca, hãy mở ca trước khi bán', 'SHIFT_NOT_OPEN');
  return s;
}

export async function openShift(actor, { openingCash, note }) {
  const shiftId = uuid();
  try {
    await withTx(async (conn) => {
      await query(`INSERT INTO PosShift (shiftId, staffId, openingCash, note) VALUES (?,?,?,?)`, [shiftId, actor.staffId, openingCash, note ?? null], conn);
      await audit(conn, { actorId: actor.accountId, action: 'OPEN', entityType: 'POS_SHIFT', entityId: shiftId, newValue: { openingCash } });
    });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY' && /uq_posshift_open/.test(e.message)) throw conflict('Bạn đang có một ca đang mở', 'SHIFT_ALREADY_OPEN');
    throw e;
  }
  return getShift(actor, shiftId);
}

export async function closeShift(actor, { countedCash, note }) {
  const shiftId = await withTx(async (conn) => {
    const [s] = await query(`SELECT * FROM PosShift WHERE staffId = ? AND status = 'OPEN' FOR UPDATE`, [actor.staffId], conn);
    if (!s) throw notFound('Bạn chưa mở ca', 'SHIFT_NOT_OPEN');
    const t = await totals(s.shiftId, conn);
    const expectedCash = s.openingCash + t.cash - t.refundCash;
    const difference = countedCash - expectedCash;
    await query(
      `UPDATE PosShift SET status = 'CLOSED', closedAt = NOW(), expectedCash = ?, countedCash = ?, difference = ?, note = COALESCE(?, note) WHERE shiftId = ?`,
      [expectedCash, countedCash, difference, note ?? null, s.shiftId],
      conn,
    );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CLOSE',
      entityType: 'POS_SHIFT',
      entityId: s.shiftId,
      newValue: { expectedCash, countedCash, difference },
    });
    return s.shiftId;
  });
  return getShift(actor, shiftId);
}

export async function currentShift(actor) {
  const s = await openShiftOf(actor.staffId);
  if (!s) throw notFound('Bạn chưa mở ca', 'SHIFT_NOT_OPEN');
  return withTotals(s);
}

export async function getShift(actor, shiftId) {
  const [s] = await query('SELECT s.*, st.fullName AS staffName FROM PosShift s JOIN Staff st ON st.staffId = s.staffId WHERE s.shiftId = ?', [shiftId]);
  if (!s) throw notFound('Không tìm thấy ca');
  if (actor.role !== ROLE.ADMIN && s.staffId !== actor.staffId) throw forbidden();
  return withTotals(s);
}

export async function listShifts(actor, { staffId, page }) {
  const own = actor.role === ROLE.ADMIN ? staffId : actor.staffId;
  const where = own ? 'WHERE s.staffId = ?' : '';
  const params = own ? [own] : [];
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM PosShift s ${where}`, params);
  const items = await query(
    `SELECT s.shiftId, s.staffId, st.fullName AS staffName, s.status, s.openingCash, s.expectedCash, s.countedCash, s.difference, s.openedAt, s.closedAt
       FROM PosShift s JOIN Staff st ON st.staffId = s.staffId ${where} ORDER BY s.openedAt DESC, s.shiftId LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, PAGE_SIZE.DEFAULT)],
  );
  return paged(items, total, page, PAGE_SIZE.DEFAULT);
}

export async function shiftReport(r) {
  const [start, end] = range(r);
  const closed = `sh.status = 'CLOSED' AND sh.closedAt >= ? AND sh.closedAt < ?`;
  const cashiers = await reportQuery(
    `SELECT st.staffId, st.fullName AS staffName, COUNT(*) AS shifts, SUM(sh.difference < 0) AS shortShifts, SUM(sh.difference > 0) AS overShifts,
            SUM(LEAST(sh.difference, 0)) AS shortage, SUM(GREATEST(sh.difference, 0)) AS overage, SUM(sh.difference) AS netDifference
       FROM PosShift sh JOIN Staff st ON st.staffId = sh.staffId WHERE ${closed} GROUP BY st.staffId, st.fullName ORDER BY netDifference, st.staffId`,
    [start, end],
  );
  const sales = await reportQuery(
    `SELECT sh.staffId, p.method AS paymentMethod, COUNT(DISTINCT s.saleId) AS sales, SUM(p.amount) AS amount
       FROM PosShift sh JOIN PosSale s ON s.shiftId = sh.shiftId AND ${SOLD} JOIN PosSalePayment p ON p.saleId = s.saleId WHERE ${closed} GROUP BY sh.staffId, p.method`,
    [start, end],
  );
  const saleCounts = await reportQuery(
    `SELECT sh.staffId, COUNT(*) AS sales FROM PosShift sh JOIN PosSale s ON s.shiftId = sh.shiftId AND ${SOLD} WHERE ${closed} GROUP BY sh.staffId`,
    [start, end],
  );
  const rows = cashiers.map((c) => {
    const mine = sales.filter((x) => x.staffId === c.staffId);
    const sum = (m) => mine.find((x) => x.paymentMethod === m)?.amount ?? 0;
    return {
      ...c,
      shortShifts: Number(c.shortShifts),
      overShifts: Number(c.overShifts),
      sales: saleCounts.find((x) => x.staffId === c.staffId)?.sales ?? 0,
      cash: sum('CASH'),
      transfer: sum('TRANSFER'),
      card: sum('CARD'),
    };
  });
  const total = (k) => rows.reduce((n, x) => n + x[k], 0);
  return {
    from: start,
    to: end,
    cashiers: rows,
    totals: { shifts: total('shifts'), shortage: total('shortage'), overage: total('overage'), netDifference: total('netDifference') },
  };
}
