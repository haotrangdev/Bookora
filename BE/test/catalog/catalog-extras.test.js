import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, uuid, rnd } from '../helpers.js';

let oldEd, newEd, workId;
const A = () => ({ token: ctx.adminToken });
const patch = (id, body) => api('PATCH', `/api/admin/editions/${id}/details`, { ...A(), body });

before(async () => {
  await setup();
  oldEd = await mkEdition('Sách tái bản', 90000, 5, { tags: ['Thiếu Nhi', 'phiêu lưu'], ageMin: 6, ageMax: 10 });
  workId = (await query('SELECT workId FROM Edition WHERE editionId = ?', [oldEd]))[0].workId;
  newEd = await mkEdition('Bỏ qua', 99000, 5, { workId });
});
after(teardown);

test('tag chuẩn hóa chữ thường, lọc theo tag và theo độ tuổi', async () => {
  const d = await api('GET', `/api/books/${workId}`);
  assert.deepEqual(d.data.tags, ['phiêu lưu', 'thiếu nhi']);
  assert.equal(d.data.ageMin, 6);
  const byTag = await api('GET', `/api/books?tag=${encodeURIComponent('thiếu nhi')}`);
  assert.ok(byTag.data.items.some((b) => b.workId === workId));
  assert.ok((await api('GET', '/api/books?age=8')).data.items.some((b) => b.workId === workId));
  assert.ok(!(await api('GET', '/api/books?age=15')).data.items.some((b) => b.workId === workId));
  assert.equal((await patch(oldEd, { tags: ['mới'] })).data.tags[0], 'mới');
  assert.deepEqual((await api('GET', `/api/books/${workId}`)).data.tags, ['mới']);
});

test('độ tuổi: tối thiểu lớn hơn tối đa bị từ chối', async () => {
  const r = await patch(oldEd, { ageMin: 12 });
  assert.equal(r.status, 422);
  assert.equal(r.data.error.code, 'INVALID_AGE_RANGE');
});

test('ấn bản thay thế: cùng tác phẩm, không tự trỏ chính mình', async () => {
  assert.equal((await patch(oldEd, { replacedByEditionId: newEd })).status, 200);
  const d = await api('GET', `/api/books/${workId}`);
  assert.equal(d.data.editions.find((e) => e.editionId === oldEd).replacedByEditionId, newEd);
  assert.equal((await patch(oldEd, { replacedByEditionId: oldEd })).data.error.code, 'REPLACED_BY_SELF');
  const other = await mkEdition('Sách khác', 50000, 1);
  assert.equal((await patch(oldEd, { replacedByEditionId: other })).data.error.code, 'REPLACED_BY_OTHER_WORK');
  assert.equal((await patch(oldEd, { replacedByEditionId: null })).status, 200);
});

test('ảnh phụ: hiện trong chi tiết theo thứ tự, đổi thứ tự, xóa', async () => {
  const ids = [uuid(), uuid(), uuid()];
  for (const [i, id] of ids.entries())
    await query('INSERT INTO EditionImage (imageId, editionId, url, sortOrder) VALUES (?,?,?,?)', [id, oldEd, `/uploads/covers/${rnd}-${i}.webp`, i]);
  const ed = async () => (await api('GET', `/api/books/${workId}`)).data.editions.find((e) => e.editionId === oldEd);
  assert.deepEqual(
    (await ed()).images.map((i) => i.imageId),
    ids,
  );
  const rev = [...ids].reverse();
  const r = await api('PUT', `/api/admin/editions/${oldEd}/images/order`, { ...A(), body: { imageIds: rev } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(
    (await ed()).images.map((i) => i.imageId),
    rev,
  );
  assert.equal((await api('PUT', `/api/admin/editions/${oldEd}/images/order`, { ...A(), body: { imageIds: [ids[0]] } })).status, 422);
  assert.equal((await api('DELETE', `/api/admin/editions/${oldEd}/images/${ids[0]}`, A())).status, 200);
  assert.equal((await api('DELETE', `/api/admin/editions/${oldEd}/images/${ids[0]}`, A())).status, 404);
  assert.equal((await ed()).images.length, 2);
});
