import { audit } from '../../lib/audit.js';
import { replaySepay } from '../payment/index.js';
import { diffStatement } from './reconcile.query.js';

export async function replayMissing(actor, body) {
  const { missingInSystem } = await diffStatement(body);
  const results = [];
  for (const m of missingInSystem) {
    const r = await replaySepay(m.payload).catch((e) => ({ result: 'ERROR', error: e.message }));
    results.push({ id: m.id, amount: m.amount, result: r.result ?? (r.ignored ? 'IGNORED' : 'OK'), ...(r.error ? { error: r.error } : {}) });
  }
  await audit(undefined, { actorId: actor.accountId, action: 'RECONCILE_REPLAY', entityType: 'SEPAY', newValue: { count: results.length, results } });
  return { replayed: results.length, results };
}
