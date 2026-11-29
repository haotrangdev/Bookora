import { query } from '../../db.js';
import { uuid } from '../../utils/security.js';

export const recordMovement = (conn, { editionId, type, quantity, qtyAfter, refType, refId, reason, actor }) =>
  query(
    'INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter, referenceType, referenceId, reason, performedBy) VALUES (?,?,?,?,?,?,?,?,?)',
    [uuid(), editionId, type, quantity, qtyAfter, refType ?? null, refId ?? null, reason ?? null, actor?.staffId ?? null],
    conn,
  );

export async function moveOnHand(conn, { editionId, delta, ...movement }) {
  await query('UPDATE Inventory SET qtyOnHand = qtyOnHand + ? WHERE editionId = ?', [delta, editionId], conn);
  const [{ qtyOnHand }] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [editionId], conn);
  await recordMovement(conn, { editionId, quantity: delta, qtyAfter: qtyOnHand, ...movement });
  return qtyOnHand;
}
