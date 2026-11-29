import { query } from '../../db.js';
import { slugify } from '../../utils/text.js';

export async function uniqueSlug(conn, title, excludeWorkId = null) {
  const base = slugify(title) || 'sach';
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const [hit] = await query(
      'SELECT workId FROM Work WHERE slug = ? AND workId <> ? UNION ALL SELECT workId FROM WorkSlugAlias WHERE slug = ? LIMIT 1',
      [slug, excludeWorkId ?? '', slug],
      conn,
    );
    if (!hit) return slug;
  }
}
