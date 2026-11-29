import { query } from '../../db.js';
import { nameLike } from '../../utils/text.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';

export async function listItems(def, { q, page }) {
  const n = q ? nameLike(['name'], q) : null;
  const where = q ? `WHERE ${n.sql}` : '',
    params = q ? n.params : [];
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM ${def.table} ${where}`, params);
  const items = await query(`SELECT * FROM ${def.table} ${where} ORDER BY name LIMIT ? OFFSET ?`, [...params, ...limitOffset(page, PAGE_SIZE.LARGE)]);
  return paged(items, total, page, PAGE_SIZE.LARGE);
}
