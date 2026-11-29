import { query, withTx } from '../../db.js';
import { unprocessable } from '../../utils/errors.js';
import { uuid } from '../../utils/security.js';
import { normalizeEmail, toE164VN } from '../../utils/text.js';
import { ROLE, ACCOUNT_STATUS } from '../../constants.js';
import { flagGuestPhoneConflict } from './auth.service.js';

const GUEST_EMAIL_DOMAIN = 'guest.bookora.invalid';
const guestEmailFor = (e164) => `g${e164.slice(1)}@${GUEST_EMAIL_DOMAIN}`;

export async function findOrCreateGuest({ phone, email, name }, outer) {
  const e164 = toE164VN(phone);
  if (!e164) throw unprocessable('Số điện thoại không hợp lệ', 'INVALID_PHONE');
  const contactEmail = email ? normalizeEmail(email) : null;
  const run = async (conn) => {
    const find = async () =>
      (
        await query(
          `SELECT c.customerId, a.accountId FROM Account a JOIN Customer c ON c.accountId = a.accountId WHERE a.email = ? AND a.status = 'GUEST' FOR UPDATE`,
          [guestEmailFor(e164)],
          conn,
        )
      )[0];
    let row = await find();
    let created = false;
    if (!row) {
      const accountId = uuid();
      try {
        await query(
          `INSERT INTO Account (accountId, email, passwordHash, role, status) VALUES (?,?,NULL,?,?)`,
          [accountId, guestEmailFor(e164), ROLE.CUSTOMER, ACCOUNT_STATUS.GUEST],
          conn,
        );
        const customerId = uuid();
        await query(
          `INSERT INTO Customer (customerId, accountId, fullName, phone, contactEmail) VALUES (?,?,?,?,?)`,
          [customerId, accountId, name.trim().slice(0, 100), e164, contactEmail],
          conn,
        );
        row = { customerId, accountId };
        created = true;
        await flagGuestPhoneConflict(conn, customerId, e164);
      } catch (e) {
        if (e.code !== 'ER_DUP_ENTRY') throw e;
        row = await find();
      }
    }
    if (!created) {
      await query(
        `UPDATE Customer SET fullName = ?, contactEmail = COALESCE(?, contactEmail) WHERE customerId = ?`,
        [name.trim().slice(0, 100), contactEmail, row.customerId],
        conn,
      );
    }
    return { ...row, phone: e164, created };
  };
  return outer ? run(outer) : withTx(run);
}
