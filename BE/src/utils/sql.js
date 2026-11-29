export const COVER_SQL = `COALESCE(e.coverImageUrl, '/uploads/covers/default.webp')`;
export const PRICE_SQL = `COALESCE(e.salePrice, e.listPrice)`;
export const AVAILABLE_SQL = `COALESCE(i.qtyAvailable, 0)`;
export const windowSql = (p = '') => `(${p}startAt IS NULL OR ${p}startAt <= NOW()) AND (${p}endAt IS NULL OR ${p}endAt > NOW())`;
