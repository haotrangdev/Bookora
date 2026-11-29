import { LRUCache } from 'lru-cache';
import { config } from '../../config.js';
import { query } from '../../db.js';
import { logIntegration } from '../../lib/integrationLog.js';
import { unprocessable } from '../../utils/errors.js';
import { INVALID_ISBN_MSG, isValidIsbn13, normalizeIsbn } from '../../utils/text.js';

const cache = new LRUCache({ max: 1000, ttl: config.bookLookup.cacheTtlMs });

const cleanBook = (b) => ({
  title: b.title?.trim() || null,
  authors: (b.authors ?? []).map((a) => a.trim()).filter(Boolean),
  publisher: b.publisher?.trim() || null,
  language: b.language ?? null,
  pageCount: Number(b.pageCount) > 0 ? Number(b.pageCount) : null,
  publishedYear: Number(String(b.publishedDate ?? '').match(/\d{4}/)?.[0]) || null,
  description: b.description?.trim() || null,
  categories: (b.categories ?? []).map((c) => c.trim()).filter(Boolean),
  coverImageUrl: b.coverImageUrl ?? null,
});

async function get(provider, url, isbn) {
  const rec = { provider, endpoint: `GET ${url.split('?')[0]}`, referenceId: isbn };
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(config.bookLookup.timeoutMs) });
    rec.status = res.status;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    rec.success = true;
    return json;
  } catch (e) {
    rec.success = false;
    rec.response = e.message;
    return null;
  } finally {
    await logIntegration(rec);
  }
}

async function fromGoogle(isbn) {
  const { googleUrl, googleKey } = config.bookLookup;
  const qs = new URLSearchParams({ q: `isbn:${isbn}`, ...(googleKey ? { key: googleKey } : {}) });
  const v = (await get('GOOGLE_BOOKS', `${googleUrl}?${qs}`, isbn))?.items?.[0]?.volumeInfo;
  if (!v?.title) return null;
  return cleanBook({ ...v, coverImageUrl: v.imageLinks?.thumbnail?.replace(/^http:/, 'https:') });
}

async function fromOpenLibrary(isbn) {
  const key = `ISBN:${isbn}`;
  const qs = new URLSearchParams({ bibkeys: key, format: 'json', jscmd: 'data' });
  const v = (await get('OPEN_LIBRARY', `${config.bookLookup.openLibraryUrl}?${qs}`, isbn))?.[key];
  if (!v?.title) return null;
  return cleanBook({
    title: v.title,
    authors: v.authors?.map((a) => a.name),
    publisher: v.publishers?.[0]?.name,
    pageCount: v.number_of_pages,
    publishedDate: v.publish_date,
    categories: v.subjects?.slice(0, 3).map((s) => s.name),
    coverImageUrl: v.cover?.large ?? v.cover?.medium,
  });
}

async function lookupExternal(isbn) {
  const hit = cache.get(isbn);
  if (hit) return hit;
  for (const [source, fn] of [
    ['GOOGLE_BOOKS', fromGoogle],
    ['OPEN_LIBRARY', fromOpenLibrary],
  ]) {
    const book = await fn(isbn);
    if (book) {
      const found = { source, book };
      cache.set(isbn, found);
      return found;
    }
  }
  return { source: 'NONE', book: null };
}

export async function lookupIsbn(rawIsbn) {
  const isbn = normalizeIsbn(rawIsbn);
  if (!isValidIsbn13(isbn)) throw unprocessable(INVALID_ISBN_MSG, 'INVALID_ISBN');
  const [existing] = await query('SELECT editionId, workId FROM Edition WHERE isbn = ?', [isbn]);
  if (existing) return { isbn, source: 'INTERNAL', existing, book: null };
  return { isbn, existing: null, ...(await lookupExternal(isbn)) };
}
