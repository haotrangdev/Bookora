import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { query } from '../../db.js';
import { INVALID_ISBN_MSG, isValidIsbn13, normalizeIsbn, normalizeSku } from '../../utils/text.js';
import { unprocessable } from '../../utils/errors.js';
import { dateOnly } from '../../utils/date.js';
import { editionBody } from './catalog.schema.js';
import { createEdition } from './catalog.service.js';

const MAX_ROWS = 500;
const PLACEHOLDER_WORK = '00000000-0000-4000-8000-000000000000';
const LISTS = ['authors', 'categories', 'tags', 'translators'];
const NUMBERS = [
  'volumeNo',
  'ageMin',
  'ageMax',
  'listPrice',
  'salePrice',
  'pageCount',
  'weightGram',
  'lengthMm',
  'widthMm',
  'heightMm',
  'publishedYear',
  'editionNo',
  'vatRate',
];
const ALIAS = {
  sku: 'sku',
  'mã sku': 'sku',
  'mã sản phẩm': 'sku',
  'tên sách': 'title',
  'phụ đề': 'subtitle',
  'tên gốc': 'originalTitle',
  'tác giả': 'authors',
  'dịch giả': 'translators',
  nxb: 'publisher',
  'nhà xuất bản': 'publisher',
  'thể loại': 'categories',
  'định dạng': 'format',
  'giá bìa': 'listPrice',
  'giá bán': 'salePrice',
  'số trang': 'pageCount',
  'trọng lượng': 'weightGram',
  'năm xuất bản': 'publishedYear',
  'ngày xuất bản': 'publishedDate',
  'lần tái bản': 'editionNo',
  'ngôn ngữ': 'language',
  'mô tả': 'description',
};
const KEYS = [
  'isbn',
  'sku',
  'workKey',
  'title',
  'subtitle',
  'originalTitle',
  'authors',
  'translators',
  'publisher',
  'categories',
  'tags',
  'format',
  'listPrice',
  'salePrice',
  'pageCount',
  'weightGram',
  'lengthMm',
  'widthMm',
  'heightMm',
  'publishedYear',
  'publishedDate',
  'editionNo',
  'vatRate',
  'language',
  'ageMin',
  'ageMax',
  'volumeNo',
  'description',
  'coverImageUrl',
];
const CANON = new Map(KEYS.map((k) => [k.toLowerCase(), k]));

const text = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return dateOnly(v);
  if (typeof v === 'object') return text(v.richText ? v.richText.map((t) => t.text).join('') : (v.text ?? v.result));
  return String(v)
    .replace(/^\uFEFF/, '')
    .trim();
};
const headerKey = (h) => {
  const k = text(h)
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
  return ALIAS[k] ?? CANON.get(k.replace(/ /g, '')) ?? null;
};

async function readSheet(file) {
  const wb = new ExcelJS.Workbook();
  try {
    const ws = /\.csv$/i.test(file.originalname)
      ? await wb.csv.read(Readable.from([file.buffer]), { map: (v) => v })
      : (await wb.xlsx.load(file.buffer), wb.worksheets[0]);
    if (!ws) throw new Error('empty');
    return ws;
  } catch {
    throw unprocessable('Không đọc được tệp. Chỉ hỗ trợ .xlsx hoặc .csv (UTF-8)', 'INVALID_FILE');
  }
}

async function readRows(file) {
  if (!file) throw unprocessable('Thiếu tệp (trường "file")', 'INVALID_FILE');
  const ws = await readSheet(file);
  const keys = ws.getRow(1).values.slice(1).map(headerKey);
  if (!keys.includes('isbn')) throw unprocessable('Dòng đầu tiên phải là tiêu đề cột và có cột isbn', 'MISSING_HEADER');
  if (ws.rowCount - 1 > MAX_ROWS) throw unprocessable(`Mỗi lần nhập tối đa ${MAX_ROWS} dòng`, 'TOO_MANY_ROWS');
  const rows = [];
  for (let n = 2; n <= ws.rowCount; n++) {
    const raw = {};
    keys.forEach((k, i) => {
      const v = text(ws.getRow(n).getCell(i + 1).value);
      if (k && v) raw[k] = v;
    });
    if (Object.keys(raw).length) rows.push({ row: n, raw });
  }
  return rows;
}

const toBody = (raw) => {
  const d = { ...raw };
  for (const k of LISTS)
    if (d[k] !== undefined)
      d[k] = d[k]
        .split(/[;|]/)
        .map((x) => x.trim())
        .filter(Boolean);
  for (const k of NUMBERS) if (d[k] !== undefined) d[k] = Number(d[k].replace(/[.,](?=\d{3}\b)/g, ''));
  delete d.workKey;
  return d;
};

async function findExistingKeys(rows) {
  const isbns = rows
    .map((r) => normalizeIsbn(r.raw.isbn ?? ''))
    .filter(Boolean)
    .concat('');
  const skus = rows.map((r) => normalizeSku(r.raw.sku ?? '')).filter(Boolean);
  const isbn = new Set((await query('SELECT isbn FROM Edition WHERE isbn IN (?)', [isbns])).map((r) => r.isbn));
  const sku = new Set(skus.length ? (await query('SELECT sku FROM Edition WHERE sku IN (?)', [skus])).map((r) => r.sku) : []);
  return { isbn, sku };
}

function duplicateErrors(value, label, existing, seen, row) {
  const errors = [];
  if (!value) return errors;
  if (existing.has(value)) errors.push(`${label} đã tồn tại trong hệ thống`);
  if (seen.has(value)) errors.push(`${label} trùng với dòng ${seen.get(value)} trong tệp`);
  else seen.set(value, row);
  return errors;
}

function validateRow({ row, raw }, { existing, seenIsbn, seenSku, works }) {
  const isbn = normalizeIsbn(raw.isbn ?? '');
  const grouped = Boolean(raw.workKey && works.has(raw.workKey));
  const parsed = editionBody.safeParse({ ...toBody(raw), ...(grouped ? { workId: works.get(raw.workKey) } : {}) });
  const errors = [];
  if (!parsed.success) errors.push(...parsed.error.issues.map((i) => `${i.path.join('.') || 'dòng'}: ${i.message}`));
  if (isbn && !isValidIsbn13(isbn)) errors.push(INVALID_ISBN_MSG);
  if (parsed.success && parsed.data.salePrice != null && parsed.data.salePrice >= parsed.data.listPrice)
    errors.push('Giá khuyến mãi phải nhỏ hơn giá niêm yết');
  errors.push(...duplicateErrors(isbn, 'ISBN', existing.isbn, seenIsbn, row));
  errors.push(...duplicateErrors(normalizeSku(raw.sku ?? ''), 'SKU', existing.sku, seenSku, row));
  return { parsed, grouped, errors };
}

async function commitRow(actor, res, raw, data, works) {
  try {
    const created = await createEdition(actor, data);
    if (raw.workKey) works.set(raw.workKey, created.workId);
    Object.assign(res, { status: 'CREATED', editionId: created.editionId, workId: created.workId, sku: created.sku });
  } catch (e) {
    Object.assign(res, { status: 'ERROR', errors: [e.message] });
  }
}

function summarize(commit, results) {
  const count = (s) => results.filter((r) => r.status === s).length;
  return { commit, total: results.length, created: count('CREATED'), valid: count('WILL_CREATE'), failed: count('ERROR'), rows: results };
}

export async function importEditions(actor, file, commit) {
  const rows = await readRows(file);
  const ctx = { existing: await findExistingKeys(rows), seenIsbn: new Map(), seenSku: new Map(), works: new Map() };
  const results = [];
  for (const item of rows) {
    const { row, raw } = item;
    const res = { row, isbn: raw.isbn ?? null, status: 'WILL_CREATE', errors: [] };
    results.push(res);
    const { parsed, grouped, errors } = validateRow(item, ctx);
    if (errors.length) {
      Object.assign(res, { status: 'ERROR', errors });
      continue;
    }
    if (!commit) {
      if (raw.workKey && !grouped) ctx.works.set(raw.workKey, PLACEHOLDER_WORK);
      continue;
    }
    await commitRow(actor, res, raw, parsed.data, ctx.works);
  }
  return summarize(commit, results);
}

export async function templateXlsx() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sach');
  ws.addRow(KEYS);
  ws.addRow([
    '9786041234563',
    '',
    'bo-1',
    'Tên sách mẫu',
    '',
    '',
    'Tác giả A; Tác giả B',
    '',
    'NXB Trẻ',
    'Văn học; Thiếu nhi',
    'phiêu lưu',
    'Bìa mềm',
    120000,
    '',
    240,
    350,
  ]);
  ws.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
