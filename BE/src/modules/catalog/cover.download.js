import { config } from '../../config.js';

const ALLOWED_HOST = /(^|\.)(books\.google\.com|googleusercontent\.com|gutenberg\.org|openlibrary\.org|archive\.org)$/;

export async function downloadCover(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(config.bookLookup.timeoutMs) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 0 && buf.length <= config.bookLookup.coverMaxBytes ? buf : null;
  } catch {
    return null;
  }
}
