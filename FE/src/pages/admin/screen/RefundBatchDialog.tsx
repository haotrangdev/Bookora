import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api';
import { money } from '../../../components/Drawer';
import type { Row } from './types';

type Result = { confirmed: number; skipped: { refundId: string; reason: string }[] };

export function RefundBatchDialog({ rows, onClose, onDone }: { rows: Row[]; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [shared, setShared] = useState('');
  const [result, setResult] = useState<Result>();
  const ref = (r: Row) => refs[r.refundId]?.trim() ?? '';
  const missing = rows.filter((r) => !ref(r)).length;
  const total = rows.reduce((s, r) => s + Number(r.amount), 0);
  const mutation = useMutation({
    mutationFn: () =>
      api<Result>('/api/admin/refunds/batch/confirm', { method: 'POST', body: { items: rows.map((r) => ({ refundId: r.refundId, bankTxnRef: ref(r) })) } }),
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ['/api/admin/refunds'] });
      onDone();
    },
  });
  return (
    <div className="overlay" onClick={onClose}>
      <form
        className="dialog wide"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        <h3>Xác nhận đã chuyển khoản theo lô</h3>
        {result ? (
          <>
            <p>Đã xác nhận {result.confirmed} khoản.</p>
            {!!result.skipped.length && <p className="warn">Bỏ qua {result.skipped.length} khoản (đã hoàn trước đó hoặc không tồn tại).</p>}
            <button type="button" onClick={onClose}>
              Đóng
            </button>
          </>
        ) : (
          <>
            <p>
              {rows.length} khoản · tổng {money(total)}. Nhập mã giao dịch ngân hàng cho từng khoản.
            </p>
            <div className="pager">
              <input placeholder="Mã giao dịch dùng chung" value={shared} onChange={(e) => setShared(e.target.value)} />
              <button type="button" disabled={!shared.trim()} onClick={() => setRefs(Object.fromEntries(rows.map((r) => [r.refundId, shared.trim()])))}>
                Áp dụng cho tất cả
              </button>
            </div>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Mã hoàn</th>
                    <th>Người nhận</th>
                    <th>Số tiền</th>
                    <th>Mã giao dịch</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.refundId}>
                      <td>{r.refundCode}</td>
                      <td>
                        {r.accountHolderName} <small>{r.bankName}</small>
                      </td>
                      <td>{money(r.amount)}</td>
                      <td>
                        <input required maxLength={100} value={refs[r.refundId] ?? ''} onChange={(e) => setRefs({ ...refs, [r.refundId]: e.target.value })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > 500 && <p className="err">Tối đa 500 khoản mỗi lần.</p>}
            {mutation.error && <p className="err">{mutation.error.message}</p>}
            <div className="pager">
              <button type="submit" disabled={mutation.isPending || missing > 0 || rows.length > 500}>
                {mutation.isPending ? 'Đang xử lý...' : `Xác nhận ${rows.length} khoản`}
              </button>
              <button type="button" onClick={onClose}>
                Đóng
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
