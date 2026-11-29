import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { setup, teardown, ctx, realFetch, query, rnd } from '../helpers.js';

const isbn13 = () => {
  const d = '978608' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
  let s = 0;
  for (let i = 0; i < 12; i++) s += +d[i] * (i % 2 ? 3 : 1);
  return d + ((10 - (s % 10)) % 10);
};
const HEAD = ['isbn', 'workKey', 'title', 'authors', 'publisher', 'format', 'listPrice', 'weightGram', 'tags'];
const post = (buf, name, commit) => {
  const fd = new FormData();
  fd.append('file', new Blob([buf]), name);
  return realFetch(`${ctx.baseUrl}/api/admin/editions/import?commit=${commit}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${ctx.adminToken}` },
    body: fd,
  }).then(async (r) => ({ status: r.status, data: await r.json() }));
};
const xlsx = async (rows) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('S');
  [HEAD, ...rows].forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
};
const count = async (isbns) => (await query('SELECT COUNT(*) AS n FROM Edition WHERE isbn IN (?)', [isbns]))[0].n;

before(setup);
after(teardown);

test('nhập Excel: xem trước báo lỗi từng dòng, không ghi DB; xác nhận thì tạo và gộp cùng tác phẩm theo workKey', async () => {
  const [a, b, bad, c] = [isbn13(), isbn13(), '9786041111111', isbn13()];
  const buf = await xlsx([
    [a, 'g1', `Sách nhập ${rnd}`, 'Tác giả A; Tác giả B', `NXB I ${rnd}`, 'Bìa mềm', 120000, 300, 'Phiêu Lưu; kinh dị'],
    [b, 'g1', '', '', `NXB I ${rnd}`, 'Bìa cứng', 60000, 300, ''],
    [bad, '', 'Sai ISBN', 'TG', 'NXB', 'Bìa mềm', 1000, 100, ''],
    [a, '', 'Trùng ISBN', 'TG', 'NXB', 'Bìa mềm', 1000, 100, ''],
    [c, '', 'Thiếu NXB', 'TG', '', 'Bìa mềm', 1000, 100, ''],
  ]);
  const pv = await post(buf, 'sach.xlsx', false);
  assert.equal(pv.status, 200, JSON.stringify(pv.data));
  assert.deepEqual([pv.data.total, pv.data.valid, pv.data.failed, pv.data.created], [5, 2, 3, 0]);
  assert.equal(pv.data.rows[2].errors.length > 0, true);
  assert.match(pv.data.rows[3].errors.join(), /trùng với dòng 2/);
  assert.equal(await count([a, b]), 0);

  const ok = await post(buf, 'sach.xlsx', true);
  assert.equal(ok.data.created, 2);
  assert.equal(await count([a, b]), 2);
  assert.equal(ok.data.rows[0].workId, ok.data.rows[1].workId);
  assert.equal((await query('SELECT COUNT(*) AS n FROM WorkTag WHERE workId = ?', [ok.data.rows[0].workId]))[0].n, 2);

  const again = await post(buf, 'sach.xlsx', true);
  assert.equal(again.data.created, 0);
  assert.match(again.data.rows[0].errors.join(), /đã tồn tại/);
});

test('nhập CSV có BOM và tiêu đề tiếng Việt; tệp không có cột isbn bị từ chối', async () => {
  const i = isbn13();
  const csv = `\uFEFFisbn,tên sách,tác giả,nxb,định dạng,giá bìa,trọng lượng\n${i},Sách CSV ${rnd},Tác giả C,NXB CSV,Bìa cứng,"150.000",400\n`;
  const r = await post(Buffer.from(csv), 'sach.csv', true);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.created, 1);
  assert.equal((await query('SELECT listPrice FROM Edition WHERE isbn = ?', [i]))[0].listPrice, 150000);
  const bad = await post(Buffer.from('tên sách\nA\n'), 'x.csv', false);
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'MISSING_HEADER');
  assert.equal((await post(Buffer.from('khong phai excel'), 'x.xlsx', false)).data.error.code, 'INVALID_FILE');
});

test('tải tệp mẫu', async () => {
  const r = await realFetch(`${ctx.baseUrl}/api/admin/editions/import/template.xlsx`, { headers: { authorization: `Bearer ${ctx.adminToken}` } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /spreadsheetml/);
});

test('nhập Excel có cột sku: giữ SKU nhập tay (in hoa), bỏ trống thì tự sinh, báo trùng và sai định dạng', async () => {
  const [a, b, c, d, e] = [isbn13(), isbn13(), isbn13(), isbn13(), isbn13()];
  const k = `IM${rnd}`.toUpperCase().slice(0, 12);
  const row = (isbn, sku) => [isbn, sku, `Sách SKU ${rnd}`, 'TG', `NXB S ${rnd}`, 'Bìa mềm', 1000, 100];
  const buf = async (rows) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    [['isbn', 'sku', 'title', 'authors', 'publisher', 'format', 'listPrice', 'weightGram'], ...rows].forEach((r) => ws.addRow(r));
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const file = await buf([row(a, k.toLowerCase()), row(b, ''), row(c, k), row(d, 'sai sku!')]);
  const pv = await post(file, 'sku.xlsx', false);
  assert.deepEqual([pv.data.valid, pv.data.failed], [2, 2], JSON.stringify(pv.data));
  assert.match(pv.data.rows[2].errors.join(), /SKU trùng với dòng 2/);
  assert.equal(pv.data.rows[3].errors.length > 0, true);

  const ok = await post(file, 'sku.xlsx', true);
  assert.equal(ok.data.created, 2);
  assert.equal(ok.data.rows[0].sku, k);
  assert.match(ok.data.rows[1].sku, /^SP\d{6}$/);
  assert.equal((await query('SELECT sku FROM Edition WHERE isbn = ?', [a]))[0].sku, k);

  const dup = await post(await buf([row(e, k)]), 'sku2.xlsx', false);
  assert.match(dup.data.rows[0].errors.join(), /SKU đã tồn tại/);
});
