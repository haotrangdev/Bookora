import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, mkEdition, newCustomer, query, rnd, ctx } from '../helpers.js';
import { notifyNewEditions } from '../../src/modules/follow/index.js';

before(setup);
after(teardown);

test('theo dõi tác giả: báo email một lần khi có ấn bản mới, bỏ theo dõi thì thôi', async () => {
  const author = `Tác giả ${rnd}`;
  const first = await mkEdition('Sách đầu', 80000, 5, { authors: [author] });
  const [{ authorId }] = await query('SELECT wa.authorId FROM WorkAuthor wa JOIN Edition e ON e.workId = wa.workId WHERE e.editionId = ?', [first]);
  const c = await newCustomer('fol');
  const at = { token: c.token };

  assert.equal((await api('PUT', `/api/follows/AUTHOR/${authorId}`, at)).data.added, true);
  assert.equal((await api('PUT', `/api/follows/AUTHOR/${authorId}`, at)).data.added, false);
  assert.equal((await api('PUT', `/api/follows/SERIES/${c.customerId}`, at)).status, 404);
  assert.equal((await api('GET', '/api/follows', at)).data[0].name, author);

  await query('UPDATE Follow SET lastNotifiedAt = NOW() - INTERVAL 1 HOUR WHERE customerId = ?', [c.customerId]);
  const second = await mkEdition('Sách mới', 90000, 5, { authors: [author] });
  assert.ok(second);
  assert.equal((await notifyNewEditions()).sent >= 1, true);
  const mails = () =>
    query(
      `SELECT body FROM EmailOutbox WHERE toEmail = (SELECT a.email FROM Account a JOIN Customer c ON c.accountId = a.accountId WHERE c.customerId = ?) AND dedupeKey LIKE 'follow-new:%'`,
      [c.customerId],
    );
  const m = await mails();
  assert.equal(m.length, 1);
  assert.match(m[0].body, /Sách mới/);
  await notifyNewEditions();
  assert.equal((await mails()).length, 1);

  assert.equal((await api('DELETE', `/api/follows/AUTHOR/${authorId}`, at)).data.removed, true);
  assert.equal((await api('GET', '/api/follows', at)).data.length, 0);
});

test('theo dõi: ấn bản tạo ẩn rồi bật bán vẫn được báo, dù đã có email khác trước đó', async () => {
  const author = `Tác giả ẩn ${rnd}`;
  const first = await mkEdition('Sách đầu', 80000, 5, { authors: [author] });
  const [{ authorId }] = await query('SELECT wa.authorId FROM WorkAuthor wa JOIN Edition e ON e.workId = wa.workId WHERE e.editionId = ?', [first]);
  const c = await newCustomer('hid');
  await api('PUT', `/api/follows/AUTHOR/${authorId}`, { token: c.token });
  await query('UPDATE Follow SET lastNotifiedAt = NOW() - INTERVAL 1 HOUR WHERE customerId = ?', [c.customerId]);
  const hidden = await mkEdition('Sách ẩn rồi bán', 70000, 5, { authors: [author] });
  await query(`UPDATE Edition SET businessStatus = 'HIDDEN', createdAt = NOW() - INTERVAL 30 MINUTE WHERE editionId = ?`, [hidden]);
  const visible = await mkEdition('Sách bán ngay', 90000, 5, { authors: [author] });
  await notifyNewEditions();
  await query('UPDATE Follow SET lastNotifiedAt = NOW() - INTERVAL 5 SECOND WHERE customerId = ?', [c.customerId]);
  await query('UPDATE Edition SET createdAt = NOW() - INTERVAL 10 SECOND WHERE editionId = ?', [visible]);

  const on = await api('PATCH', `/api/admin/editions/${hidden}`, { token: ctx.adminToken, body: { businessStatus: 'ON_SALE', reason: 'mở bán' } });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  assert.ok((await notifyNewEditions()).sent >= 1);
  const mails = await query(
    `SELECT body FROM EmailOutbox WHERE toEmail = (SELECT a.email FROM Account a JOIN Customer c ON c.accountId = a.accountId WHERE c.customerId = ?) AND dedupeKey LIKE 'follow-new:%'`,
    [c.customerId],
  );
  assert.equal(mails.length, 2);
  assert.ok(mails.some((m) => m.body.includes('Sách ẩn rồi bán')));
  const [{ onSaleAt }] = await query('SELECT onSaleAt FROM Edition WHERE editionId = ?', [hidden]);
  assert.ok(onSaleAt);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM Edition WHERE editionId = ? AND onSaleAt IS NULL', [first]);
  assert.equal(n, 1);
});
