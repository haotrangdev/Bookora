import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';

const shape = (g) => ({ ...g, discountPercent: Number(g.discountPercent) });

export const customerGroupOf = async (customerId, conn) => {
  const [g] = await query(
    `SELECT g.groupCode, g.name, g.discountPercent FROM Customer c JOIN CustomerGroup g ON g.groupCode = c.groupCode
      WHERE c.customerId = ? AND g.status = 'ACTIVE'`,
    [customerId],
    conn,
  );
  return g ? shape(g) : null;
};

export const listGroups = async () =>
  (await query(`SELECT g.*, (SELECT COUNT(*) FROM Customer c WHERE c.groupCode = g.groupCode) AS customerCount FROM CustomerGroup g ORDER BY g.groupCode`)).map(
    shape,
  );

export async function getGroup(groupCode) {
  const [g] = await query('SELECT * FROM CustomerGroup WHERE groupCode = ?', [groupCode]);
  if (!g) throw notFound('Không tìm thấy nhóm khách', 'GROUP_NOT_FOUND');
  return shape(g);
}
