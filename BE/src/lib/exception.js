import { query } from '../db.js';
import { uuid } from '../utils/security.js';

export const EXCEPTION_DUE_DAYS = 3;
export const EXCEPTION_AUTO_CLOSE_DAYS = 30;
export const TICKET_OVERDUE_DUE_DAYS = 1;
export const RETURN_AWAITING_AUTO_CLOSE_DAYS = 365;

const OPEN_STATUSES = "('OPEN','IN_PROGRESS')";

export const exceptionDeadlineSql = (dueDays = EXCEPTION_DUE_DAYS, autoCloseDays = EXCEPTION_AUTO_CLOSE_DAYS) =>
  `NOW() + INTERVAL ${Number(dueDays)} DAY, NOW() + INTERVAL ${Number(autoCloseDays)} DAY`;

export async function raiseException(
  conn,
  {
    type,
    refType = null,
    refId = null,
    detail = null,
    level = null,
    dueDays = EXCEPTION_DUE_DAYS,
    autoCloseDays = EXCEPTION_AUTO_CLOSE_DAYS,
    skipIfOpen = false,
    ignoreDuplicate = false,
  },
) {
  if (skipIfOpen) {
    const [open] = await query(
      `SELECT 1 FROM ExceptionItem WHERE type = ? AND refId = ? AND status IN ${OPEN_STATUSES} LIMIT 1`,
      [type, refId],
      conn ?? undefined,
    );
    if (open) return null;
  }
  const exceptionId = uuid();
  const res = await query(
    `INSERT ${ignoreDuplicate ? 'IGNORE ' : ''}INTO ExceptionItem (exceptionId, type, refType, refId, level, detail, dueAt, autoCloseAt)
     VALUES (?, ?, ?, ?, ?, ?, ${exceptionDeadlineSql(dueDays, autoCloseDays)})`,
    [exceptionId, type, refType, refId, level, detail === null ? null : String(detail).slice(0, 500)],
    conn ?? undefined,
  );
  return res.affectedRows ? exceptionId : null;
}
