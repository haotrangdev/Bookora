import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict } from '../../utils/errors.js';
import { uuid } from '../../utils/security.js';
import { OUTSTANDING } from './cod.query.js';
import { raiseException } from '../../lib/exception.js';

export async function recordCodRemittance(actor, { refCode, receivedAt, amount, feeAmount = 0, ghnOrderCodes, note }) {
  const codes = [...new Set(ghnOrderCodes)];
  return withTx(async (conn) => {
    const [dup] = await query('SELECT remitId FROM CodRemittance WHERE refCode = ?', [refCode], conn);
    if (dup) throw conflict('Mã đối soát này đã được ghi nhận', 'COD_REMIT_EXISTS');
    const ships = await query(`SELECT s.shipmentId, s.ghnOrderCode, s.codAmount ${OUTSTANDING} AND s.ghnOrderCode IN (?) FOR UPDATE`, [codes], conn);
    const found = new Set(ships.map((s) => s.ghnOrderCode));
    const invalid = codes.filter((c) => !found.has(c));
    if (invalid.length) throw conflict('Có vận đơn không hợp lệ hoặc đã được đối soát', 'COD_REMIT_INVALID_SHIPMENTS', { invalid });
    const codTotal = ships.reduce((a, s) => a + Number(s.codAmount), 0);
    const difference = amount - (codTotal - feeAmount);
    const remitId = uuid();
    await query(
      `INSERT INTO CodRemittance (remitId, refCode, receivedAt, codTotal, feeAmount, amount, shipmentCount, note, createdBy) VALUES (?,?,?,?,?,?,?,?,?)`,
      [remitId, refCode, receivedAt, codTotal, feeAmount, amount, ships.length, note ?? null, actor.accountId],
      conn,
    );
    await query('UPDATE Shipment SET codRemitId = ? WHERE shipmentId IN (?)', [remitId, ships.map((s) => s.shipmentId)], conn);
    if (difference)
      await raiseException(conn, {
        type: 'GHN_RECONCILE_COD',
        refType: 'COD_REMIT',
        refId: remitId,
        level: 0,
        detail: `Đợt ${refCode}: COD ${codTotal} − phí ${feeAmount} = ${codTotal - feeAmount}, GHN chuyển ${amount} (lệch ${difference})`,
      });
    await audit(conn, {
      actorId: actor.accountId,
      action: 'COD_REMIT',
      entityType: 'COD_REMIT',
      entityId: remitId,
      newValue: { refCode, codTotal, feeAmount, amount, difference },
    });
    return { remitId, refCode, shipmentCount: ships.length, codTotal, feeAmount, amount, difference };
  });
}
