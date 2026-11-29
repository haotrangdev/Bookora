import { query, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { getInt, isOn } from '../../lib/params.js';
import { conflict, unprocessable } from '../../utils/errors.js';
import { removeAccents } from '../../utils/text.js';
import { resolveLocation } from '../geo/index.js';
import { getAddress } from './address.query.js';

const lockCustomer = (conn, customerId) => query('SELECT customerId FROM Customer WHERE customerId = ? FOR UPDATE', [customerId], conn);

async function setDefault(conn, customerId, addressId) {
  await query('UPDATE Address SET isDefault = (addressId = ?) WHERE customerId = ?', [addressId, customerId], conn);
}

export async function createAddress(customerId, d) {
  return withTx(async (conn) => {
    await lockCustomer(conn, customerId);
    const max = await getInt('MAX_ADDRESSES');
    const [{ n }] = await query('SELECT COUNT(*) AS n FROM Address WHERE customerId = ?', [customerId], conn);
    if (n >= max) throw conflict(`Chỉ lưu tối đa ${max} địa chỉ`, 'ADDRESS_LIMIT');
    const loc = await resolveLocation(conn, d);
    const addressId = uuid();
    await query(
      `INSERT INTO Address (addressId, customerId, receiverName, phone, province, district, ward, ghnProvinceId, ghnDistrictId, ghnWardCode, detail, isDefault)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,FALSE)`,
      [addressId, customerId, d.receiverName, d.phone, loc.province, loc.district, loc.ward, d.ghnProvinceId, d.ghnDistrictId ?? null, d.ghnWardCode, d.detail],
      conn,
    );
    if (n === 0 || d.isDefault) await setDefault(conn, customerId, addressId);
    return getAddress(customerId, addressId, conn);
  });
}

export async function updateAddress(customerId, addressId, d) {
  return withTx(async (conn) => {
    await lockCustomer(conn, customerId);
    await getAddress(customerId, addressId, conn);
    const sets = [],
      params = [];
    for (const k of ['receiverName', 'phone', 'detail'])
      if (d[k] !== undefined) {
        sets.push(`${k} = ?`);
        params.push(d[k]);
      }
    if (d.ghnWardCode !== undefined) {
      const loc = await resolveLocation(conn, d);
      sets.push('province = ?', 'district = ?', 'ward = ?', 'ghnProvinceId = ?', 'ghnDistrictId = ?', 'ghnWardCode = ?', 'needsConfirm = FALSE');
      params.push(loc.province, loc.district, loc.ward, d.ghnProvinceId, d.ghnDistrictId ?? null, d.ghnWardCode);
    }
    if (sets.length) await query(`UPDATE Address SET ${sets.join(', ')} WHERE addressId = ?`, [...params, addressId], conn);
    if (d.isDefault) await setDefault(conn, customerId, addressId);
    return getAddress(customerId, addressId, conn);
  });
}

export async function confirmAddress(customerId, addressId) {
  return withTx(async (conn) => {
    await lockCustomer(conn, customerId);
    const a = await getAddress(customerId, addressId, conn);
    const loc = await resolveLocation(conn, { ghnProvinceId: a.ghnProvinceId, ghnDistrictId: a.ghnDistrictId, ghnWardCode: a.ghnWardCode });
    await query(
      'UPDATE Address SET province = ?, district = ?, ward = ?, needsConfirm = FALSE WHERE addressId = ?',
      [loc.province, loc.district, loc.ward, addressId],
      conn,
    );
    return getAddress(customerId, addressId, conn);
  });
}

const nameKey = (s) =>
  removeAccents(String(s ?? ''))
    .toLowerCase()
    .replace(/\b(thanh pho|tinh|tp|phuong|xa|thi tran|dac khu)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export async function suggestTwoLevel(customerId, addressId) {
  const a = await getAddress(customerId, addressId);
  if (a.ghnDistrictId == null) throw conflict('Địa chỉ này đã là địa chỉ 2 cấp', 'ADDRESS_ALREADY_V2');
  if (!(await isOn('ADDRESS_MODEL_V2'))) throw unprocessable('Cửa hàng chưa hỗ trợ địa chỉ 2 cấp', 'ADDRESS_MODEL_DISABLED');
  const province = (await query('SELECT provinceId, name FROM GhnProvinceV2 WHERE active')).find((p) => nameKey(p.name) === nameKey(a.province)) ?? null;
  const wards = province
    ? (await query('SELECT CAST(wardId AS CHAR) AS wardCode, name FROM GhnWardV2 WHERE provinceId = ? AND active', [province.provinceId])).filter(
        (w) => nameKey(w.name) === nameKey(a.ward),
      )
    : [];
  return { province, wards };
}

export async function makeDefault(customerId, addressId) {
  return withTx(async (conn) => {
    await lockCustomer(conn, customerId);
    await getAddress(customerId, addressId, conn);
    await setDefault(conn, customerId, addressId);
    return getAddress(customerId, addressId, conn);
  });
}

export async function deleteAddress(customerId, addressId) {
  return withTx(async (conn) => {
    await lockCustomer(conn, customerId);
    const a = await getAddress(customerId, addressId, conn);
    await query('DELETE FROM Address WHERE addressId = ?', [addressId], conn);
    let newDefaultId = null;
    if (a.isDefault) {
      const [next] = await query('SELECT addressId FROM Address WHERE customerId = ? ORDER BY lastUsedAt DESC, addressId LIMIT 1', [customerId], conn);
      if (next) {
        newDefaultId = next.addressId;
        await setDefault(conn, customerId, newDefaultId);
      }
    }
    return { deleted: true, newDefaultId };
  });
}

export const touchAddress = (conn, addressId) => query('UPDATE Address SET lastUsedAt = NOW() WHERE addressId = ?', [addressId], conn);
