import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';

const FIELDS = `addressId, receiverName, phone, province, district, ward, ghnProvinceId, ghnDistrictId, ghnWardCode, detail, isDefault, needsConfirm, lastUsedAt`;
const present = (r) => ({ ...r, isDefault: !!r.isDefault, needsConfirm: !!r.needsConfirm });

export async function listAddresses(customerId) {
  const rows = await query(`SELECT ${FIELDS} FROM Address WHERE customerId = ? ORDER BY isDefault DESC, lastUsedAt DESC, addressId`, [customerId]);
  return { items: rows.map(present) };
}

export async function getAddress(customerId, addressId, conn) {
  const [r] = await query(`SELECT ${FIELDS} FROM Address WHERE addressId = ? AND customerId = ?`, [addressId, customerId], conn);
  if (!r) throw notFound('Không tìm thấy địa chỉ');
  return present(r);
}

export const addressSnapshot = (a) => ({
  addressId: a.addressId,
  receiverName: a.receiverName,
  phone: a.phone,
  province: a.province,
  district: a.district,
  ward: a.ward,
  detail: a.detail,
  ghnProvinceId: a.ghnProvinceId,
  ghnDistrictId: a.ghnDistrictId,
  ghnWardCode: a.ghnWardCode,
});
