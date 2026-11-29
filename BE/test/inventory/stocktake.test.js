import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newStaff, query, uuid } from '../helpers.js';

before(async () => {
  await setup();
  await query("UPDATE StockTake SET status = 'CANCELLED' WHERE status IN ('COUNTING','SUBMITTED')");
});
after(teardown);

const staff = (m, p, body) => api(m, p, { token: ctx.staffToken, body });
const admin = (m, p, body) => api(m, p, { token: ctx.adminToken, body });
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const open = async (lines, note = 'Kiểm kê cuối quý') => {
  const r = await staff('POST', '/api/stocktakes', { note, lines: lines.map((editionId) => ({ editionId })) });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.stockTakeId;
};
const count = (id, rows) =>
  staff('PUT', `/api/stocktakes/${id}/counts`, { lines: rows.map(([editionId, countedQty, extra]) => ({ editionId, countedQty, ...extra })) });
const sale = (ed, qty, after) =>
  query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter) VALUES (?,?,?,?,?)`, [uuid(), ed, 'SALE', -qty, after]);
const manager = async () => {
  const s = await newStaff('stmgr');
  const r = await admin('PUT', `/api/admin/staff/${s.staffId}/permissions`, { jobRole: 'MANAGER', grant: [], deny: [] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return s;
};

test('quy trình đủ bước: chốt → đếm → nộp → duyệt; tồn chỉ đổi khi duyệt, chênh lệch tính theo thời điểm đếm', async () => {
  const a = await mkEdition('Kiểm A', 100000, 10),
    b = await mkEdition('Kiểm B', 50000, 20);
  await query('UPDATE Edition SET costPrice = 100000 WHERE editionId = ?', [a]);
  const id = await open([a, b]);
  const created = (await staff('GET', `/api/stocktakes/${id}`)).data;
  assert.equal(created.status, 'COUNTING');
  assert.equal(created.summary.total, 2);
  assert.equal(created.summary.uncounted, 2);

  assert.equal((await count(id, [[a, 8]])).status, 200);
  await sale(b, 3, 17);
  await query('UPDATE Inventory SET qtyOnHand = 17 WHERE editionId = ?', [b]);
  assert.equal((await count(id, [[b, 20, { countedAt: new Date(Date.now() - 3600_000).toISOString() }]])).status, 200);
  assert.equal(await onHand(a), 10, 'đếm xong chưa được đổi tồn');

  const draft = (await staff('GET', `/api/stocktakes/${id}`)).data.summary;
  assert.equal(draft.counted, 2);
  assert.equal(draft.shortageQty, 2);
  assert.equal(draft.shortageLines, 1);
  assert.equal(draft.matched, 1);

  const sub = await staff('POST', `/api/stocktakes/${id}/submit`, {});
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.equal((await count(id, [[a, 9]])).status, 409, 'đã nộp thì không sửa số đếm');
  const header = (await staff('GET', `/api/stocktakes/${id}`)).data;
  assert.equal(header.status, 'SUBMITTED');
  assert.equal(header.varianceQty, -2);
  assert.equal(header.varianceValue, -200000);

  const ap = await admin('POST', `/api/stocktakes/${id}/approve`, { note: 'Đã đối chiếu' });
  assert.equal(ap.status, 200, JSON.stringify(ap.data));
  assert.equal(ap.data.changed, 1);
  assert.equal(await onHand(a), 8);
  assert.equal(await onHand(b), 17);
  const mv = await query(`SELECT quantity, qtyAfter, movementType FROM StockMovement WHERE referenceType = 'STOCK_TAKE' AND referenceId = ?`, [id]);
  assert.deepEqual([mv[0].movementType, mv[0].quantity, mv[0].qtyAfter], ['ADJUST', -2, 8]);

  const done = (await admin('GET', `/api/stocktakes/${id}/lines`)).data.items.find((l) => l.editionId === a);
  assert.deepEqual([done.expectedQty, done.diffQty, done.diffValue], [10, -2, -200000]);
  assert.equal((await admin('POST', `/api/stocktakes/${id}/approve`, {})).status, 409, 'duyệt hai lần');
  assert.equal((await admin('GET', `/api/stocktakes/${id}`)).data.status, 'APPROVED');
});

test('còn dòng chưa đếm: không nộp được, trừ khi bỏ qua (dòng bỏ qua bị loại khỏi phiếu)', async () => {
  const a = await mkEdition('Chưa đếm A', 10000, 5),
    b = await mkEdition('Chưa đếm B', 10000, 5);
  const id = await open([a, b]);
  await count(id, [[a, 5]]);
  const r = await staff('POST', `/api/stocktakes/${id}/submit`, {});
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'UNCOUNTED_LINES');
  const ok = await staff('POST', `/api/stocktakes/${id}/submit`, { skipUncounted: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.skipped, 1);
  assert.equal(ok.data.summary.total, 1);
  await staff('POST', `/api/stocktakes/${id}/cancel`, { reason: 'Dọn test' });
});

test('trả lại: về trạng thái đếm, dòng yêu cầu đếm lại bị xóa số đếm, nộp lại được', async () => {
  const a = await mkEdition('Đếm lại A', 10000, 10),
    b = await mkEdition('Đếm lại B', 10000, 10);
  const id = await open([a, b]);
  await count(id, [
    [a, 7],
    [b, 10],
  ]);
  await staff('POST', `/api/stocktakes/${id}/submit`, {});
  const rej = await admin('POST', `/api/stocktakes/${id}/reject`, { reason: 'Chênh lệch lớn, đếm lại sách A', recountEditionIds: [a] });
  assert.equal(rej.status, 200, JSON.stringify(rej.data));
  const t = (await staff('GET', `/api/stocktakes/${id}`)).data;
  assert.equal(t.status, 'COUNTING');
  assert.equal(t.reviewNote, 'Chênh lệch lớn, đếm lại sách A');
  assert.equal(t.summary.uncounted, 1);
  assert.equal((await staff('POST', `/api/stocktakes/${id}/submit`, {})).data.error.code, 'UNCOUNTED_LINES');
  await count(id, [[a, 9]]);
  assert.equal((await staff('POST', `/api/stocktakes/${id}/submit`, {})).status, 200);
  assert.equal((await admin('POST', `/api/stocktakes/${id}/approve`, {})).status, 200);
  assert.equal(await onHand(a), 9);
});

test('phân quyền: nhân viên thường không duyệt; người nộp (không phải ADMIN) không tự duyệt', async () => {
  const a = await mkEdition('Quyền duyệt', 10000, 10);
  const id = await open([a]);
  await count(id, [[a, 9]]);
  await staff('POST', `/api/stocktakes/${id}/submit`, {});
  assert.equal((await staff('POST', `/api/stocktakes/${id}/approve`, {})).status, 403);
  assert.equal((await staff('POST', `/api/stocktakes/${id}/reject`, { reason: 'thử' })).status, 403);
  await staff('POST', `/api/stocktakes/${id}/cancel`, { reason: 'Dọn test' });

  const m = await manager();
  const b = await mkEdition('Tự duyệt', 10000, 10);
  const id2 = (await api('POST', '/api/stocktakes', { token: m.token, body: { lines: [{ editionId: b }] } })).data.stockTakeId;
  await api('PUT', `/api/stocktakes/${id2}/counts`, { token: m.token, body: { lines: [{ editionId: b, countedQty: 9 }] } });
  await api('POST', `/api/stocktakes/${id2}/submit`, { token: m.token, body: {} });
  const self = await api('POST', `/api/stocktakes/${id2}/approve`, { token: m.token, body: {} });
  assert.equal(self.status, 403);
  assert.equal(self.data.error.code, 'SELF_APPROVAL');
  assert.equal((await admin('POST', `/api/stocktakes/${id2}/approve`, {})).status, 200);
});

test('một sách chỉ nằm trong một phiếu mở; điều chỉnh lẻ bị chặn cho tới khi phiếu duyệt/hủy', async () => {
  const a = await mkEdition('Khóa sách', 10000, 10);
  const id = await open([a]);
  const dup = await staff('POST', '/api/stocktakes', { lines: [{ editionId: a }] });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.error.code, 'EDITION_IN_STOCKTAKE');
  const adj = () => staff('POST', '/api/inventory/adjustments', { reason: 'Điều chỉnh lẻ', lines: [{ editionId: a, actualQty: 7 }] });
  const blocked = await adj();
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'EDITION_IN_STOCKTAKE');
  await staff('POST', `/api/stocktakes/${id}/cancel`, { reason: 'Hủy phiên' });
  assert.equal((await staff('GET', `/api/stocktakes/${id}`)).data.status, 'CANCELLED');
  assert.equal((await count(id, [[a, 5]])).status, 409, 'phiếu hủy không đếm tiếp');
  assert.equal((await admin('POST', `/api/stocktakes/${id}/approve`, {})).status, 409);
  assert.equal((await adj()).status, 201);
  assert.equal(await onHand(a), 7);
});

test('duyệt bị chặn khi số đếm làm tồn âm / thấp hơn hàng đang giữ: cả phiếu giữ nguyên chờ duyệt', async () => {
  const a = await mkEdition('Vi phạm', 10000, 10);
  const id = await open([a]);
  const t0 = new Date(Date.now() - 3600_000).toISOString();
  await count(id, [[a, 0, { countedAt: t0 }]]);
  await sale(a, 10, 0);
  await query('UPDATE Inventory SET qtyOnHand = 0 WHERE editionId = ?', [a]);
  const lines = (await staff('GET', `/api/stocktakes/${id}/lines?filter=problem`)).data.items;
  assert.equal(lines.length, 1);
  assert.equal(lines[0].problem.code, 'NEGATIVE_AFTER');
  await staff('POST', `/api/stocktakes/${id}/submit`, {});
  const ap = await admin('POST', `/api/stocktakes/${id}/approve`, {});
  assert.equal(ap.status, 409);
  assert.equal(ap.data.error.code, 'ADJUST_REJECTED');
  assert.equal((await admin('GET', `/api/stocktakes/${id}`)).data.status, 'SUBMITTED');
  assert.equal(await onHand(a), 0);
  await admin('POST', `/api/stocktakes/${id}/cancel`, { reason: 'Dọn test' });
});

test('chốt toàn bộ kho: lấy mọi ấn bản còn tồn; đếm sách ngoài danh sách thì tự thêm dòng; hư hỏng không được tăng', async () => {
  const a = await mkEdition('Toàn kho A', 10000, 4),
    extra = await mkEdition('Ngoài danh sách', 10000, 0);
  const r = await staff('POST', '/api/stocktakes', { note: 'Kiểm kê toàn kho' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.stockTakeId;
  const all = (await staff('GET', `/api/stocktakes/${id}/lines?q=${encodeURIComponent('Toàn kho A')}`)).data;
  assert.equal(all.items[0].systemQty, 4);
  assert.equal((await staff('POST', '/api/stocktakes', { lines: [{ editionId: a }] })).status, 409, 'phiếu toàn kho đang mở chặn phiếu khác');

  const add = await count(id, [[extra, 2]]);
  assert.equal(add.status, 200, JSON.stringify(add.data));
  assert.equal(add.data.added, 1);
  const bad = await count(id, [[a, 6, { type: 'DAMAGE' }]]);
  assert.equal(bad.status, 200);
  const prob = (await staff('GET', `/api/stocktakes/${id}/lines?filter=problem`)).data.items;
  assert.equal(prob[0].problem.code, 'DAMAGE_INCREASE');
  await staff('POST', `/api/stocktakes/${id}/cancel`, { reason: 'Dọn test' });
});
