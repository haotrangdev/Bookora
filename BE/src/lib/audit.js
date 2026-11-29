import { query } from '../db.js';
import { uuid } from '../utils/security.js';

export async function audit(conn, { actorId = null, action, entityType, entityId = null, oldValue = null, newValue = null, reason = null }) {
  await query(
    `INSERT INTO AuditLog (logId, actorId, action, entityType, entityId, oldValue, newValue, reason)
     VALUES (?,?,?,?,?,?,?,?)`,
    [
      uuid(),
      actorId,
      action,
      entityType,
      entityId,
      oldValue === null ? null : JSON.stringify(oldValue),
      newValue === null ? null : JSON.stringify(newValue),
      reason,
    ],
    conn,
  );
}

export const auditSystem = (conn, { rule, params = {}, newValue = {}, ...rest }) =>
  audit(conn, { ...rest, actorId: null, newValue: { actor: 'SYSTEM', rule, params, ...newValue } });
