import { isOn, getInt } from '../../lib/params.js';
import { auditSystem } from '../../lib/audit.js';
import { logIntegration } from '../../lib/integrationLog.js';
import { DAY_MS, hourVN, isoDateVN } from '../../utils/date.js';
import { anomalies, summary } from './reconcile.query.js';
import { raiseException } from '../../lib/exception.js';

const KEYS = ['orderMismatch'];
const ID = { orderMismatch: 'orderId' };

export async function reconcileDaily(now = new Date()) {
  if (!(await isOn('RECONCILE_AUTO'))) return { ran: false, reason: 'OFF' };
  const hour = await getInt('RECONCILE_HOUR_VN');
  if (hourVN(now) !== hour) return { ran: false, reason: 'NOT_HOUR' };
  const day = isoDateVN(new Date(now.getTime() - DAY_MS));
  const [sum, an] = await Promise.all([summary({ from: day, to: day }), anomalies()]);
  const issues = KEYS.flatMap((k) => an[k].map((r) => ({ kind: k, id: r[ID[k]], detail: JSON.stringify(r) })));
  let created = 0;
  for (const i of issues) {
    const id = await raiseException(null, {
      type: 'RECONCILE_MISMATCH',
      refType: i.kind,
      refId: i.id,
      level: Math.floor(new Date(`${day}T00:00:00Z`).getTime() / DAY_MS),
      detail: `[${day}] ${i.kind}: ${i.detail}`,
      ignoreDuplicate: true,
    });
    if (id) created += 1;
  }
  await logIntegration({
    provider: 'SEPAY',
    direction: 'OUT',
    endpoint: 'reconcile-daily',
    response: JSON.stringify({ day, ok: !issues.length, received: sum.received, issues: issues.length }),
    success: !issues.length,
  });
  if (created)
    await auditSystem(undefined, { rule: 'RECONCILE_AUTO', params: { hour }, action: 'RECONCILE_DAILY', entityType: 'SEPAY', newValue: { day, created } });
  return { ran: true, day, issues: issues.length, created };
}
