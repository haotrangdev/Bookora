import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, get, ApiError } from '../../../api';
import type { Row } from './types';
import { Drawer, Fields, money, when } from '../../../components/Drawer';
import { d } from '../../../format';
import { vi } from '../../../labels';

type Line = { detailId: string; isbn: string; title: string; quantity: number; unitCost: number; lineTotal: number };
type Voucher = Row & { details: Line[]; adjustments: Row[] };
type Result = { totalQuantity: number; totalAmount: number; purchaseOrder?: { poCode: string; status: string; warnings: { isbn: string; message: string }[] } };

export function VoucherDetail({ voucherId, canWrite, onClose }: { voucherId: string; canWrite: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: v, error, isLoading } = useQuery({ queryKey: ['voucher', voucherId], queryFn: () => get<Voucher>(`/api/import-vouchers/${voucherId}`) });
  const [recv, setRecv] = useState<Record<string, string>>({});
  const [scan, setScan] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Result>();
  const draft = v?.status === 'DRAFT';
  const qty = (l: Line) => (recv[l.detailId] === undefined ? l.quantity : Number(recv[l.detailId]));
  const valid = (l: Line) => Number.isInteger(qty(l)) && qty(l) >= 0 && qty(l) <= 100_000;
  const lines = v?.details ?? [];
  const totalQty = lines.reduce((s, l) => s + (valid(l) ? qty(l) : 0), 0);
  const totalAmt = lines.reduce((s, l) => s + (valid(l) ? qty(l) * Number(l.unitCost) : 0), 0);
  const diff = lines.filter((l) => qty(l) !== l.quantity).length;
  const canSubmit = draft && canWrite && lines.every(valid) && totalQty > 0;

  const confirm = useMutation({
    mutationFn: () =>
      api<Result>(`/api/import-vouchers/${voucherId}/confirm`, {
        method: 'POST',
        body: { lines: lines.map((l) => ({ detailId: l.detailId, receivedQty: qty(l), ...(scan[l.detailId]?.trim() && { isbn: scan[l.detailId].trim() }) })) },
      }),
    onSuccess: (r) => {
      setDone(r);
      qc.invalidateQueries({ queryKey: ['voucher', voucherId] });
      qc.invalidateQueries({ queryKey: ['/api/import-vouchers'] });
      qc.invalidateQueries({ queryKey: ['/api/inventory'] });
    },
  });
  const err = confirm.error as ApiError | null;

  return (
    <Drawer title={v ? `Phiếu nhập ${v.voucherCode}` : 'Phiếu nhập'} onClose={onClose}>
      {isLoading && <p>Đang tải...</p>}
      {error && <p className="err">{error.message}</p>}
      {v && (
        <>
          <Fields
            rows={[
              ['NCC', v.supplierName],
              ['Trạng thái', v.status],
              ['Đặt hàng NCC', v.poCode],
              ['Ngày nhập', v.importDate && d(v.importDate)],
              ['Hạn trả', v.dueDate && d(v.dueDate)],
              ['Chi phí phụ', money(v.extraCost)],
              ['Xác nhận lúc', when(v.confirmedAt)],
            ]}
          />
          <table>
            <thead>
              <tr>
                <th>Sách</th>
                <th>Giá nhập</th>
                <th>Trên phiếu</th>
                {draft && canWrite && <th>Thực nhận</th>}
                {draft && canWrite && <th>Quét ISBN</th>}
                <th>Thành tiền</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const changed = draft && qty(l) !== l.quantity;
                return (
                  <tr key={l.detailId} className={changed ? 'changed' : ''}>
                    <td>
                      {l.title}
                      <br />
                      <small>{l.isbn}</small>
                    </td>
                    <td>{money(l.unitCost)}</td>
                    <td>{l.quantity}</td>
                    {draft && canWrite && (
                      <td>
                        <input
                          className="qty"
                          type="number"
                          min={0}
                          max={100000}
                          step={1}
                          value={recv[l.detailId] ?? l.quantity}
                          aria-invalid={!valid(l)}
                          onChange={(e) => setRecv({ ...recv, [l.detailId]: e.target.value })}
                        />
                      </td>
                    )}
                    {draft && canWrite && (
                      <td>
                        <input placeholder="Tùy chọn" value={scan[l.detailId] ?? ''} onChange={(e) => setScan({ ...scan, [l.detailId]: e.target.value })} />
                      </td>
                    )}
                    <td>{money(draft ? qty(l) * Number(l.unitCost) : l.lineTotal)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {draft && canWrite && (
            <div className="drawer-foot">
              <p>
                Thực nhận <strong>{totalQty}</strong> cuốn · {money(totalAmt)}
                {diff > 0 && <span className="warn"> · {diff} dòng lệch so với phiếu (dòng nhận 0 cuốn sẽ bị bỏ khỏi phiếu)</span>}
              </p>
              {err && (
                <p className="err">
                  {err.message}
                  {err.code === 'ISBN_MISMATCH' && ' — kiểm tra lại ISBN đã quét ở các dòng.'}
                </p>
              )}
              <div className="pager">
                <button disabled={!canSubmit || confirm.isPending} onClick={() => confirm.mutate()}>
                  {confirm.isPending ? 'Đang xử lý...' : 'Xác nhận nhập kho'}
                </button>
                <button onClick={() => setRecv({})} disabled={!Object.keys(recv).length}>
                  Đặt lại theo phiếu
                </button>
              </div>
            </div>
          )}
          {done && (
            <div className="notice">
              <p>
                Đã nhập kho {done.totalQuantity} cuốn ({money(done.totalAmount)}).
              </p>
              {done.purchaseOrder && (
                <p>
                  Đặt hàng {done.purchaseOrder.poCode}: {vi(done.purchaseOrder.status)}
                </p>
              )}
              {done.purchaseOrder?.warnings.map((w) => (
                <p key={w.isbn} className="warn">
                  {w.isbn}: {w.message}
                </p>
              ))}
            </div>
          )}
          {!!v.adjustments.length && (
            <>
              <h4>Điều chỉnh giá nhập</h4>
              <ul>
                {v.adjustments.map((a) => (
                  <li key={a.adjustmentId}>
                    {money(a.oldUnitCost)} → {money(a.newUnitCost)} · {a.reason} · {when(a.createdAt)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Drawer>
  );
}
