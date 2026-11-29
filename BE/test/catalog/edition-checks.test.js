import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, mkEdition, query } from '../helpers.js';

before(setup);
after(teardown);

const bad = async (id, set) => assert.rejects(query(`UPDATE Edition SET ${set} WHERE editionId = ?`, [id]), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });

test('CHECK ấn bản: sách giấy cần cân nặng, năm khớp ngày xuất bản', async () => {
  const paper = await mkEdition('Sách check giấy', 50000, 1);
  await bad(paper, 'weightGram = NULL');
  await bad(paper, `publishedDate = '2020-05-01', publishedYear = 2019`);
  await query(`UPDATE Edition SET publishedDate = '2020-05-01', publishedYear = 2020 WHERE editionId = ?`, [paper]);
});

test('CHECK kệ: số tầng/ô phải ≥ 1', async () => {
  await assert.rejects(query(`INSERT INTO Shelf (shelfId, code, zone, tiers, slots) VALUES (UUID(), ?, 'Z', 0, 5)`, [`K${Date.now() % 1e6}`]), {
    code: 'ER_CHECK_CONSTRAINT_VIOLATED',
  });
});
