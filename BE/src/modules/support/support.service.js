import { query, withTx } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { uuid } from '../../utils/security.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { pushToCustomer } from '../../lib/inbox.js';
import { getStr } from '../../lib/params.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound } from '../../utils/errors.js';
import { escapeLike } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';
import { exceptionDeadlineSql, TICKET_OVERDUE_DUE_DAYS } from '../../lib/exception.js';

const last9 = (p) =>
  String(p ?? '')
    .replace(/\D/g, '')
    .slice(-9);

async function resolveOrder(orderCode, user, phone) {
  if (!orderCode) return null;
  const [o] = await query('SELECT orderId, customerId, shippingAddressSnapshot FROM Orders WHERE orderCode = ?', [orderCode]);
  if (!o) return null;
  const owner = user?.customerId && user.customerId === o.customerId;
  const phoneMatch = phone && last9(phone) && last9(phone) === last9(o.shippingAddressSnapshot?.phone);
  return owner || phoneMatch ? o.orderId : null;
}

export async function createTicket(user, d) {
  const ticketId = uuid();
  const orderId = await resolveOrder(d.orderCode, user, d.phone);
  const ownerEmail = await getStr('OWNER_EMAIL');
  const [{ days }] = await query('SELECT complaintResponseDays AS days FROM SiteInfo WHERE siteId = 1');
  await withTx(async (conn) => {
    await query(
      'INSERT INTO SupportTicket (ticketId, customerId, orderId, orderCode, name, email, phone, category, message, dueAt) VALUES (?,?,?,?,?,?,?,?,?, NOW() + INTERVAL ? DAY)',
      [ticketId, user?.customerId ?? null, orderId, d.orderCode ?? null, d.name, d.email, d.phone ?? null, d.category, d.message, days],
      conn,
    );
    await enqueueEmail(conn, {
      dedupeKey: `ticket-ack:${ticketId}`,
      to: d.email,
      subject: 'Bookora đã nhận yêu cầu hỗ trợ của bạn',
      body: `Xin chào ${d.name},\n\nChúng tôi đã nhận yêu cầu${d.orderCode ? ` về đơn ${d.orderCode}` : ''} và sẽ phản hồi qua email này trong vòng ${days} ngày.\nMã yêu cầu: ${ticketId.slice(0, 8)}`,
    });
    await enqueueEmail(conn, {
      dedupeKey: `ticket-new:${ticketId}`,
      to: ownerEmail,
      subject: `Yêu cầu hỗ trợ mới (${d.category})${d.orderCode ? ` - ${d.orderCode}` : ''}`,
      body: `${d.name} <${d.email}> ${d.phone ?? ''}\n\n${d.message}`,
    });
  });
  const [{ dueAt }] = await query('SELECT dueAt FROM SupportTicket WHERE ticketId = ?', [ticketId]);
  return { ticketId, linkedOrder: !!orderId, dueAt };
}

export const listMine = (customerId) =>
  query(
    'SELECT ticketId, orderCode, category, message, status, reply, createdAt, dueAt, closedAt FROM SupportTicket WHERE customerId = ? ORDER BY createdAt DESC LIMIT 50',
    [customerId],
  );

const OVERDUE = `(status <> 'CLOSED' AND dueAt IS NOT NULL AND dueAt < NOW())`;

const TICKET_SORT = { createdAt: 'createdAt', dueAt: 'dueAt', status: 'status', category: 'category', name: 'name' };

export async function listTickets({ from, to, q, status, assigneeId, overdue, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const conds = [],
    params = [];
  if (q) {
    conds.push('(name LIKE ? OR email LIKE ? OR orderCode LIKE ?)');
    params.push(...Array(3).fill(`%${escapeLike(q)}%`));
  }
  if (status) (conds.push('status = ?'), params.push(status));
  if (assigneeId) (conds.push('assigneeId = ?'), params.push(assigneeId));
  if (overdue) conds.push(OVERDUE);
  const d = dayFilter('createdAt', { from, to });
  conds.push(...d.sql);
  params.push(...d.params);
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM SupportTicket ${where}`, params);
  const items = await query(
    `SELECT *, ${OVERDUE} AS overdue FROM SupportTicket ${where} ORDER BY ${sortBy(TICKET_SORT, sort, 'createdAt DESC')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items, total, page, pageSize);
}

export async function replyTicket(actor, ticketId, reply, close = true) {
  return withTx(async (conn) => {
    const [t] = await query('SELECT * FROM SupportTicket WHERE ticketId = ? FOR UPDATE', [ticketId], conn);
    if (!t) throw notFound('Không tìm thấy yêu cầu hỗ trợ');
    if (t.status === 'CLOSED') throw conflict('Yêu cầu đã được xử lý', 'TICKET_CLOSED');
    const messageId = uuid();
    const status = close ? 'CLOSED' : 'IN_PROGRESS';
    await query(
      `UPDATE SupportTicket SET status = ?, reply = ?, repliedBy = ?, closedAt = ${close ? 'NOW()' : 'NULL'} WHERE ticketId = ?`,
      [status, reply, actor.accountId, ticketId],
      conn,
    );
    await query(
      'INSERT INTO TicketMessage (messageId, ticketId, authorType, authorId, body) VALUES (?,?,?,?,?)',
      [messageId, ticketId, 'STAFF', actor.accountId, reply],
      conn,
    );
    await enqueueEmail(conn, {
      dedupeKey: `ticket-reply:${messageId}`,
      to: t.email,
      subject: `Phản hồi yêu cầu hỗ trợ${t.orderCode ? ` - ${t.orderCode}` : ''}`,
      body: `Xin chào ${t.name},\n\n${reply}`,
    });
    await pushToCustomer(conn, t.customerId, {
      type: 'SUPPORT_REPLY',
      title: `Phản hồi yêu cầu hỗ trợ${t.orderCode ? ` ${t.orderCode}` : ''}`,
      body: reply,
      refType: 'TICKET',
      refId: ticketId,
      dedupeKey: `ticket-reply:${messageId}`,
    });
    if (close)
      await query(
        `UPDATE ExceptionItem SET status = 'AUTO_RESOLVED', resolution = 'Đã phản hồi khách', resolvedAt = NOW() WHERE type = 'TICKET_OVERDUE' AND refId = ? AND status IN ('OPEN','IN_PROGRESS')`,
        [ticketId],
        conn,
      );
    await audit(conn, { actorId: actor.accountId, action: 'REPLY', entityType: 'SUPPORT_TICKET', entityId: ticketId });
    return { ticketId, status };
  });
}

export async function customerMessage(user, ticketId, body) {
  return withTx(async (conn) => {
    const [t] = await query('SELECT * FROM SupportTicket WHERE ticketId = ? AND customerId = ? FOR UPDATE', [ticketId, user.customerId], conn);
    if (!t) throw notFound('Không tìm thấy yêu cầu hỗ trợ');
    const [{ days }] = await query('SELECT complaintResponseDays AS days FROM SiteInfo WHERE siteId = 1', [], conn);
    const messageId = uuid();
    await query(
      'INSERT INTO TicketMessage (messageId, ticketId, authorType, authorId, body) VALUES (?,?,?,?,?)',
      [messageId, ticketId, 'CUSTOMER', user.accountId, body],
      conn,
    );
    const status = t.assigneeId ? 'IN_PROGRESS' : 'OPEN';
    await query('UPDATE SupportTicket SET status = ?, closedAt = NULL, dueAt = NOW() + INTERVAL ? DAY WHERE ticketId = ?', [status, days, ticketId], conn);
    await enqueueEmail(conn, {
      dedupeKey: `ticket-followup:${messageId}`,
      to: await getStr('OWNER_EMAIL'),
      subject: `Khách phản hồi yêu cầu hỗ trợ${t.orderCode ? ` - ${t.orderCode}` : ''}`,
      body: `${t.name} <${t.email}>\n\n${body}`,
    });
    return { ticketId, status };
  });
}

export const listMessages = (ticketId) =>
  query(
    `SELECT authorType, createdAt, body FROM (
       SELECT 'CUSTOMER' AS authorType, createdAt, message AS body, 0 AS ord FROM SupportTicket WHERE ticketId = ?
       UNION ALL SELECT authorType, createdAt, body, 1 FROM TicketMessage WHERE ticketId = ?
     ) m ORDER BY ord, createdAt`,
    [ticketId, ticketId],
  );

export async function listMyMessages(customerId, ticketId) {
  const [t] = await query('SELECT 1 FROM SupportTicket WHERE ticketId = ? AND customerId = ?', [ticketId, customerId]);
  if (!t) throw notFound('Không tìm thấy yêu cầu hỗ trợ');
  return listMessages(ticketId);
}

export const listTemplates = () => query('SELECT templateId, title, body FROM ReplyTemplate ORDER BY title');

export async function saveTemplate(actor, { title, body }) {
  const templateId = uuid();
  try {
    await query('INSERT INTO ReplyTemplate (templateId, title, body) VALUES (?,?,?)', [templateId, title, body]);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw conflict('Tên mẫu đã tồn tại', 'TEMPLATE_EXISTS');
    throw e;
  }
  return { templateId, title, body };
}

export async function deleteTemplate(templateId) {
  const r = await query('DELETE FROM ReplyTemplate WHERE templateId = ?', [templateId]);
  if (!r.affectedRows) throw notFound('Không tìm thấy mẫu trả lời');
  return { templateId };
}

export async function assignTicket(actor, ticketId, assigneeId) {
  return withTx(async (conn) => {
    const [t] = await query('SELECT status FROM SupportTicket WHERE ticketId = ? FOR UPDATE', [ticketId], conn);
    if (!t) throw notFound('Không tìm thấy yêu cầu hỗ trợ');
    if (t.status === 'CLOSED') throw conflict('Yêu cầu đã được xử lý', 'TICKET_CLOSED');
    if (assigneeId) {
      const [s] = await query(
        "SELECT 1 FROM Staff s JOIN Account a ON a.accountId = s.accountId WHERE s.accountId = ? AND a.status = 'ACTIVE'",
        [assigneeId],
        conn,
      );
      if (!s) throw notFound('Không tìm thấy nhân viên', 'STAFF_NOT_FOUND');
    }
    const status = assigneeId ? 'IN_PROGRESS' : 'OPEN';
    await query('UPDATE SupportTicket SET assigneeId = ?, status = ? WHERE ticketId = ?', [assigneeId, status, ticketId], conn);
    await audit(conn, { actorId: actor.accountId, action: 'ASSIGN', entityType: 'SUPPORT_TICKET', entityId: ticketId, newValue: { assigneeId } });
    return { ticketId, status, assigneeId };
  });
}

export async function flagOverdueTickets() {
  const r = await query(
    `INSERT INTO ExceptionItem (exceptionId, type, refType, refId, detail, dueAt, autoCloseAt)
     SELECT UUID(), 'TICKET_OVERDUE', 'TICKET', t.ticketId, CONCAT('Yêu cầu hỗ trợ quá hạn phản hồi (', t.category, ')', IFNULL(CONCAT(' - ', t.orderCode), '')), ${exceptionDeadlineSql(TICKET_OVERDUE_DUE_DAYS)}
       FROM SupportTicket t
      WHERE t.status <> 'CLOSED' AND t.dueAt < NOW()
        AND NOT EXISTS (SELECT 1 FROM ExceptionItem e WHERE e.type = 'TICKET_OVERDUE' AND e.refId = t.ticketId)`,
  );
  return { flagged: r.affectedRows };
}
