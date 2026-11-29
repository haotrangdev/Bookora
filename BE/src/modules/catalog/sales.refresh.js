import { query } from '../../db.js';
import { soldLive } from './sales.sql.js';

export async function refreshEditionSold() {
  const [{ at }] = await query('SELECT NOW() AS at');
  await query(
    `REPLACE INTO EditionSold (editionId, sold90, sold365, refreshedAt)
     SELECT y.editionId, COALESCE(c.sold, 0), y.sold, ?
       FROM ${soldLive(365)} y
       LEFT JOIN ${soldLive(90)} c ON c.editionId = y.editionId`,
    [at],
  );
  await query('DELETE FROM EditionSold WHERE refreshedAt < ?', [at]);
}
