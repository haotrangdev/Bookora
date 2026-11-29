import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { invalidateParams } from '../../lib/params.js';
import { notFound, unprocessable } from '../../utils/errors.js';
import { QTY_CEILING } from '../../constants.js';

const RANGES = {
  CART_MAX_QTY_PER_LINE: [1, QTY_CEILING],
  COD_DISABLE_RETURNED_COUNT: [1, 20],
  COD_DISABLE_WINDOW_DAYS: [1, 365],
  COD_LIMIT: [1, 50_000_000],
  GROUP_COD_LIMIT: [0, 200_000_000],
  GROUP_DISCOUNT_MAX_PERCENT: [1, 90],
  CUSTOMER_SESSION_DAYS: [1, 365],
  DEFAULT_PACKAGING_WEIGHT_GRAM: [1, 5000],
  FREE_SHIPPING_THRESHOLD: [0, 10_000_000],
  FREE_SHIPPING_THRESHOLD_URBAN: [0, 10_000_000],
  PAYMENT_FEE_BP: [0, 1000],
  PACKAGING_COST_PER_ORDER: [0, 1_000_000],
  GHN_SYNC_STALE_MINUTES: [1, 1440],
  GUEST_CART_TTL_DAYS: [1, 90],
  GUEST_OPEN_ORDERS_MAX: [0, 20],
  GUEST_PHONE_OTP_REQUIRED: [0, 1],
  IMPORT_DRAFT_AUTO_CANCEL_DAYS: [1, 365],
  LOGIN_LOCK_MINUTES: [1, 1440],
  MAX_ADDRESSES: [1, 50],
  MAX_LOGIN_FAILS: [1, 20],
  MEMBER_CART_TTL_DAYS: [1, 365],
  PAYMENT_TIMEOUT_MINUTES: [5, 1440],
  PO_AUTO_CLOSE_DAYS: [1, 365],
  PO_AUTO_MAX_VALUE: [0, 1000000000],
  RESET_LINK_MINUTES: [5, 1440],
  RETRY_BACKOFF_MINUTES: [1, 1440],
  RETRY_MAX_ATTEMPTS: [1, 10],
  RETURNED_AUTO_RECEIVE_DAYS: [1, 90],
  REVIEW_REPORT_HIDE_COUNT: [1, 50],
  REVIEW_WINDOW_DAYS: [1, 365],
  REVIEW_REMIND_DAYS: [0, 60],
  SAFETY_STOCK_DEFAULT: [0, 1000],
  SALES_AVG_DAYS: [1, 365],
  SEPAY_GRACE_MINUTES: [1, 120],
  ORDER_LATE_PAY_HOURS: [0, 168],
  PICKUP_HOLD_DAYS: [0, 60],
  SET_PASSWORD_LINK_HOURS: [1, 168],
  STAFF_SESSION_IDLE_MINUTES: [5, 1440],
  UNVERIFIED_ACCOUNT_TTL_DAYS: [1, 90],
  VERIFY_LINK_HOURS: [1, 168],
};
Object.assign(RANGES, {
  BIRTHDAY_ENABLED: [0, 1],
  BIRTHDAY_PERCENT: [1, 50],
  BIRTHDAY_MAX_DISCOUNT: [0, 10_000_000],
  BIRTHDAY_VALID_DAYS: [1, 90],
  POS_DISCOUNT_MAX_PERCENT: [0, 50],
  RETURN_SHIP_BACK_REFUND_MAX: [0, 500_000],
  RETURN_AUTO: [0, 1],
  RETURN_PICKUP_ENABLED: [0, 1],
  ADDRESS_MODEL_V2: [0, 1],
  RETURN_AUTO_MAX_AMOUNT: [0, 50_000_000],
  RETURN_AUTO_MAX_PER_90D: [0, 20],
  RISK_AUTO: [0, 1],
  RISK_RETURN_REQUESTS_90D: [0, 50],
  RISK_BLOCK_COD: [0, 1],
  RECONCILE_AUTO: [0, 1],
  PAYMENT_AUTOASSIGN: [0, 1],
  RECONCILE_HOUR_VN: [0, 23],
  AUTOASSIGN_WINDOW_HOURS: [1, 168],
  AUTOASSIGN_MAX_AMOUNT: [0, 50_000_000],
});
const MAX_BACKOFF_STEPS = 10;

const ENUM_LISTS = { RETURN_AUTO_REASONS: ['DEFECT', 'WRONG_ITEM', 'DAMAGED_IN_TRANSIT', 'MISSING_ITEM'] };

export function validateParam(key, value) {
  const v = String(value).trim();
  if (ENUM_LISTS[key]) {
    const parts = v.split(',').map((x) => x.trim());
    if (!v || !parts.every((x) => ENUM_LISTS[key].includes(x)))
      throw unprocessable(`Giá trị phải là danh sách trong: ${ENUM_LISTS[key].join(', ')}`, 'INVALID_PARAM_VALUE');
    return [...new Set(parts)].join(',');
  }
  const isList = key === 'RETRY_BACKOFF_MINUTES';
  const parts = isList ? v.split(',').map((s) => s.trim()) : [v];
  if (!parts.every((s) => /^\d+$/.test(s) && Number(s) <= 1_000_000_000)) {
    throw unprocessable(isList ? 'Cần danh sách số phút nguyên dương, cách nhau bằng dấu phẩy' : 'Giá trị phải là số nguyên dương', 'INVALID_PARAM_VALUE');
  }
  const [min, max] = RANGES[key] ?? [1, 1_000_000_000];
  if (isList && parts.length > MAX_BACKOFF_STEPS) throw unprocessable(`Tối đa ${MAX_BACKOFF_STEPS} lần thử lại`, 'INVALID_PARAM_VALUE');
  if (!parts.every((s) => Number(s) >= min && Number(s) <= max)) {
    throw unprocessable(`Giá trị phải từ ${min} đến ${max.toLocaleString('en-US')}${isList ? ' (mỗi lần thử lại)' : ''}`, 'INVALID_PARAM_VALUE', {
      key,
      min,
      max,
    });
  }
  return parts
    .map(String)
    .map((s) => String(Number(s)))
    .join(isList ? ',' : '');
}

export async function updateParam(actor, key, value, reason) {
  const next = validateParam(key, value);
  return withTx(async (conn) => {
    const [cur] = await query('SELECT paramValue FROM SystemParameter WHERE paramKey = ? FOR UPDATE', [key], conn);
    if (!cur) throw notFound('Không tìm thấy tham số');
    await query('UPDATE SystemParameter SET paramValue = ?, updatedBy = ? WHERE paramKey = ?', [next, actor.staffId, key], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UPDATE',
      entityType: 'PARAMETER',
      newValue: { key, value: next },
      oldValue: { key, value: cur.paramValue },
      reason,
    });
    invalidateParams();
    return { paramKey: key, paramValue: next };
  });
}
