import bcrypt from 'bcrypt';
import { query, withTx } from '../../db.js';
import { auditSystem } from '../../lib/audit.js';
import { badRequest, forbidden, unauthorized, unprocessable } from '../../utils/errors.js';
import { ACCOUNT_STATUS } from '../../constants.js';
import { getConsents } from './auth.consent.js';
import { verifyGoogleToken } from './auth.google.js';
import { verifyFacebookToken } from './auth.facebook.js';

const SCRUB = `JSON_SET(shippingAddressSnapshot, '$.receiverName', 'Đã xóa', '$.phone', '', '$.detail', 'Đã xóa')`;

async function reauth(user, { password, idToken, accessToken }) {
  if (!user.customerId) throw forbidden();
  const [acc] = await query('SELECT passwordHash, googleId, facebookId FROM Account WHERE accountId = ? AND deletedAt IS NULL', [user.accountId]);
  if (!acc) throw forbidden();
  if (acc.passwordHash) {
    if (!(password && (await bcrypt.compare(password, acc.passwordHash)))) throw badRequest('Mật khẩu không đúng', 'WRONG_PASSWORD');
  } else if (acc.googleId && idToken) {
    if ((await verifyGoogleToken(idToken)).sub !== acc.googleId) throw unauthorized('Tài khoản Google không khớp', 'REAUTH_MISMATCH');
  } else if (acc.facebookId && accessToken) {
    if ((await verifyFacebookToken(accessToken)).id !== acc.facebookId) throw unauthorized('Tài khoản Facebook không khớp', 'REAUTH_MISMATCH');
  } else {
    throw badRequest('Cần xác thực lại bằng Google/Facebook hoặc đặt mật khẩu trước', 'REAUTH_REQUIRED');
  }
}

export async function exportMyData(user, creds) {
  await reauth(user, creds);
  const id = [user.customerId];
  const [account] = await query('SELECT accountId, email, createdAt, lastLoginAt, termsAcceptedAt FROM Account WHERE accountId = ?', [user.accountId]);
  const [profile] = await query('SELECT fullName, phone, dateOfBirth, gender FROM Customer WHERE customerId = ?', id);
  const orders = await query(
    `SELECT orderId, orderCode, orderStatus, paymentStatus, shippingStatus, subtotal, discountAmount, shippingFee, totalAmount, paymentMethod, fulfillment, shipDiscountAmount, shippingAddressSnapshot, note, cancelReason, createdAt, confirmedAt, completedAt FROM Orders WHERE customerId = ? ORDER BY createdAt`,
    id,
  );
  const items = orders.length
    ? await query('SELECT orderId, editionId, quantity, unitPrice, discountAllocated FROM OrderItem WHERE orderId IN (?)', [orders.map((o) => o.orderId)])
    : [];
  return {
    exportedAt: new Date(),
    account,
    consents: await getConsents(user.accountId),
    consentHistory: await query('SELECT purpose, granted, version, source, createdAt FROM ConsentLog WHERE accountId = ? ORDER BY createdAt', [user.accountId]),
    profile,
    addresses: await query('SELECT receiverName, phone, province, district, ward, detail, isDefault FROM Address WHERE customerId = ?', id),
    orders: orders.map((o) => ({ ...o, items: items.filter((i) => i.orderId === o.orderId) })),
    reviews: await query('SELECT editionId, rating, comment, status, createdAt FROM Review WHERE customerId = ?', id),
    returns: await query(
      'SELECT returnId, orderId, reason, status, imageUrls, resolution, createdAt FROM ReturnRequest WHERE customerId = ? ORDER BY createdAt',
      id,
    ),
    preorders: await query('SELECT editionId, quantity, status, createdAt FROM Preorder WHERE customerId = ?', id),
    follows: await query('SELECT targetType, targetId, createdAt FROM Follow WHERE customerId = ?', id),
    supportTickets: await query('SELECT orderCode, category, message, status, reply, createdAt FROM SupportTicket WHERE customerId = ? ORDER BY createdAt', id),
  };
}

async function blockers(conn, customerId) {
  const id = [customerId];
  const [[o], [rt], [rf], [tk]] = await Promise.all([
    query(`SELECT COUNT(*) AS n FROM Orders WHERE customerId = ? AND orderStatus IN ('PENDING_PAYMENT','CONFIRMED','PACKING')`, id, conn),
    query(`SELECT COUNT(*) AS n FROM ReturnRequest WHERE customerId = ? AND status IN ('PENDING','APPROVED')`, id, conn),
    query(`SELECT COUNT(*) AS n FROM Refund WHERE customerId = ? AND status = 'AWAITING_TRANSFER'`, id, conn),
    query(`SELECT COUNT(*) AS n FROM SupportTicket WHERE customerId = ? AND status <> 'CLOSED'`, id, conn),
  ]);
  return {
    openOrders: Number(o.n),
    openReturns: Number(rt.n),
    pendingRefunds: Number(rf.n),
    openTickets: Number(tk.n),
  };
}

export async function deleteMe(user, creds) {
  await reauth(user, creds);
  await withTx(async (conn) => {
    const [acc] = await query('SELECT accountId FROM Account WHERE accountId = ? AND deletedAt IS NULL FOR UPDATE', [user.accountId], conn);
    if (!acc) throw forbidden();
    const b = await blockers(conn, user.customerId);
    if (Object.values(b).some(Boolean))
      throw unprocessable('Tài khoản còn đơn, đổi trả, hoàn tiền hoặc yêu cầu hỗ trợ chưa xử lý xong', 'ACCOUNT_HAS_OPEN_ITEMS', b);
    const cid = [user.customerId];
    await query(`UPDATE Orders SET shippingAddressSnapshot = ${SCRUB}, note = NULL WHERE customerId = ?`, cid, conn);
    await query(`UPDATE Quotation SET status = 'CANCELLED', decidedAt = NOW() WHERE customerId = ? AND status IN ('DRAFT','SENT')`, cid, conn);
    await query(`UPDATE Quotation SET buyerName = 'Đã xóa', buyerEmail = NULL, note = NULL WHERE customerId = ?`, cid, conn);
    await query(`UPDATE Refund SET accountNumberEnc = NULL, accountHolderName = NULL, bankName = NULL WHERE customerId = ? AND status = 'REFUNDED'`, cid, conn);
    await query(
      `UPDATE Address SET receiverName = 'Đã xóa', phone = '0', province = '-', district = NULL, ward = '-', detail = '-', isDefault = FALSE WHERE customerId = ?`,
      cid,
      conn,
    );
    await query('DELETE FROM Follow WHERE customerId = ?', cid, conn);
    await query(`UPDATE SupportTicket SET name = 'Đã xóa', email = 'deleted@deleted.bookora.invalid', phone = NULL WHERE customerId = ?`, cid, conn);
    await query('DELETE FROM Preorder WHERE customerId = ?', cid, conn);
    await query('DELETE FROM CartItem WHERE customerId = ?', cid, conn);
    await query(`UPDATE Review SET comment = NULL WHERE customerId = ?`, cid, conn);
    await query(
      `UPDATE Customer SET fullName = 'Đã xóa', phone = NULL, contactEmail = NULL, dateOfBirth = NULL, gender = NULL WHERE customerId = ?`,
      cid,
      conn,
    );
    await query(
      `UPDATE Account SET email = ?, passwordHash = '!', totpSecret = NULL, totpEnabledAt = NULL, googleId = NULL, facebookId = NULL, status = ?, lockReason = 'DELETED', deletedAt = NOW() WHERE accountId = ?`,
      [`deleted-${user.accountId}@deleted.bookora.invalid`, ACCOUNT_STATUS.LOCKED, user.accountId],
      conn,
    );
    await query('UPDATE UserSession SET revokedAt = NOW() WHERE accountId = ? AND revokedAt IS NULL', [user.accountId], conn);
    await query(`UPDATE AuthToken SET revokedAt = NOW() WHERE accountId = ? AND usedAt IS NULL AND revokedAt IS NULL`, [user.accountId], conn);
    await auditSystem(conn, {
      rule: 'ACCOUNT_DELETE',
      action: 'ACCOUNT_ANONYMIZED',
      entityType: 'ACCOUNT',
      entityId: user.accountId,
      reason: 'Khách tự xóa tài khoản',
    });
  });
}
