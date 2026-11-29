import { query, withTx } from '../../db.js';
import { uuid, datedCode } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { isoDateVN } from '../../utils/date.js';
import { vnd } from '../../utils/format.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { customerGroupOf } from '../customergroup/index.js';
import { getQuotation } from './quotation.query.js';
import { BUSINESS_STATUS } from '../../constants.js';

export async function createQuotation(actor, d) {
  return withTx(async (conn) => {
    let buyer = { name: d.buyerName, email: d.buyerEmail ?? null };
    let group = null;
    if (d.customerId) {
      const [c] = await query(
        'SELECT c.fullName, a.email FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.customerId = ?',
        [d.customerId],
        conn,
      );
      if (!c) throw notFound('Không tìm thấy khách hàng');
      buyer = { name: d.buyerName ?? c.fullName, email: d.buyerEmail ?? (/\.invalid$/i.test(c.email) ? null : c.email) };
      group = await customerGroupOf(d.customerId, conn);
    }
    const ids = d.lines.map((l) => l.editionId);
    if (new Set(ids).size !== ids.length) throw unprocessable('Có ấn bản bị trùng trong báo giá', 'DUPLICATE_LINE');
    const editions = await query('SELECT editionId, listPrice, salePrice, costPrice, businessStatus FROM Edition WHERE editionId IN (?)', [ids], conn);
    const byId = new Map(editions.map((e) => [e.editionId, e]));
    const lines = d.lines.map((l) => {
      const e = byId.get(l.editionId);
      if (!e || e.businessStatus !== BUSINESS_STATUS.ON_SALE)
        throw unprocessable('Ấn bản không còn được bán', 'EDITION_NOT_AVAILABLE', { editionId: l.editionId });
      const selling = Number(e.salePrice ?? e.listPrice);
      const unitPrice = l.unitPrice ?? (group ? Math.min(selling, Math.round((Number(e.listPrice) * (100 - group.discountPercent)) / 100)) : selling);
      if (unitPrice < Number(e.costPrice))
        throw unprocessable('Giá báo thấp hơn giá vốn', 'BELOW_COST', { editionId: l.editionId, costPrice: Number(e.costPrice) });
      return { ...l, listPrice: Number(e.listPrice), unitPrice, lineTotal: unitPrice * l.quantity };
    });
    const quotationId = uuid();
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    await query(
      `INSERT INTO Quotation (quotationId, quoteCode, customerId, buyerName, buyerEmail, taxCode, validUntil, note, subtotal, createdBy)
       VALUES (?,?,?,?,?,?, DATE_ADD(?, INTERVAL ? DAY), ?,?,?)`,
      [
        quotationId,
        datedCode('BG'),
        d.customerId ?? null,
        buyer.name,
        buyer.email,
        d.taxCode ?? null,
        isoDateVN(),
        d.validDays,
        d.note ?? null,
        subtotal,
        actor.accountId,
      ],
      conn,
    );
    for (const l of lines)
      await query(
        'INSERT INTO QuotationLine (lineId, quotationId, editionId, quantity, listPrice, unitPrice, lineTotal) VALUES (?,?,?,?,?,?,?)',
        [uuid(), quotationId, l.editionId, l.quantity, l.listPrice, l.unitPrice, l.lineTotal],
        conn,
      );
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'QUOTATION',
      entityId: quotationId,
      newValue: { subtotal, lines: lines.length },
    });
    return getQuotation(quotationId, conn);
  });
}

async function lock(conn, quotationId) {
  const [q] = await query('SELECT *, validUntil < ? AS expired FROM Quotation WHERE quotationId = ? FOR UPDATE', [isoDateVN(), quotationId], conn);
  if (!q) throw notFound('Không tìm thấy báo giá');
  return q;
}

export async function sendQuotation(actor, quotationId) {
  return withTx(async (conn) => {
    const q = await lock(conn, quotationId);
    if (q.status !== 'DRAFT') throw conflict('Chỉ gửi được báo giá nháp', 'QUOTE_NOT_DRAFT');
    if (!q.buyerEmail) throw unprocessable('Báo giá chưa có email người nhận', 'QUOTE_NO_EMAIL');
    if (q.expired) throw conflict('Báo giá đã quá hạn hiệu lực', 'QUOTE_EXPIRED');
    const full = await getQuotation(quotationId, conn);
    await query(`UPDATE Quotation SET status = 'SENT', sentAt = NOW() WHERE quotationId = ?`, [quotationId], conn);
    await enqueueEmail(conn, {
      dedupeKey: `quote-sent:${quotationId}`,
      to: q.buyerEmail,
      subject: `Báo giá ${q.quoteCode} từ Bookora`,
      body: `Xin chào ${q.buyerName},\n\nBáo giá ${q.quoteCode} (hiệu lực đến ${full.validUntil}):\n${full.lines.map((l) => `- ${l.title} (${l.isbn}) x${l.quantity}: ${vnd(l.unitPrice)}/cuốn = ${vnd(l.lineTotal)}`).join('\n')}\n\nTổng cộng: ${vnd(full.subtotal)} (chưa gồm phí vận chuyển)${q.note ? `\n\nGhi chú: ${q.note}` : ''}\n\nVui lòng phản hồi email này để xác nhận.`,
    });
    await audit(conn, { actorId: actor.accountId, action: 'SEND', entityType: 'QUOTATION', entityId: quotationId });
    return { quotationId, status: 'SENT' };
  });
}

export async function decideQuotation(actor, quotationId, accept) {
  return withTx(async (conn) => {
    const q = await lock(conn, quotationId);
    if (q.status !== 'SENT') throw conflict('Chỉ ghi nhận phản hồi cho báo giá đã gửi', 'QUOTE_NOT_SENT');
    if (accept && q.expired) throw conflict('Báo giá đã quá hạn hiệu lực', 'QUOTE_EXPIRED');
    const status = accept ? 'ACCEPTED' : 'REJECTED';
    await query('UPDATE Quotation SET status = ?, decidedAt = NOW() WHERE quotationId = ?', [status, quotationId], conn);
    await audit(conn, { actorId: actor.accountId, action: status, entityType: 'QUOTATION', entityId: quotationId });
    return { quotationId, status };
  });
}

export async function cancelQuotation(actor, quotationId) {
  return withTx(async (conn) => {
    const q = await lock(conn, quotationId);
    if (!['DRAFT', 'SENT'].includes(q.status)) throw conflict('Báo giá đã được chốt, không hủy được', 'QUOTE_NOT_CANCELLABLE');
    await query(`UPDATE Quotation SET status = 'CANCELLED', decidedAt = NOW() WHERE quotationId = ?`, [quotationId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'CANCEL', entityType: 'QUOTATION', entityId: quotationId });
    return { quotationId, status: 'CANCELLED' };
  });
}
