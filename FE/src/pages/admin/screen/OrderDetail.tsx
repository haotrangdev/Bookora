import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, get } from '../../../api';
import type { Row } from './types';
import { Drawer, Fields, money, when } from '../../../components/Drawer';
import { vi } from '../../../labels';

type Item = {
  orderItemId: string;
  title: string;
  isbn: string;
  format: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  isGift: boolean | number;
};
type Order = Row & { items: Item[]; shipments: { direction: string; status: string; ghnOrderCode: string | null; createdAt: string }[] };

const CANCELLABLE = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKING'];

export function OrderDetail({ orderId, canManage, onClose }: { orderId: string; canManage: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: o, error, isLoading } = useQuery({ queryKey: ['order', orderId], queryFn: () => get<Order>(`/api/staff/orders/${orderId}`) });
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api(`/api/staff/orders/${orderId}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['order', orderId] });
      qc.invalidateQueries({ queryKey: ['/api/staff/orders'] });
      setCancelling(false);
    },
  });
  const addr =
    o?.shippingAddressSnapshot && typeof o.shippingAddressSnapshot === 'object' ? Object.values(o.shippingAddressSnapshot).filter(Boolean).join(', ') : '';
  return (
    <Drawer title={o ? `Đơn ${o.orderCode}` : 'Chi tiết đơn hàng'} onClose={onClose}>
      {isLoading && <p>Đang tải...</p>}
      {error && <p className="err">{error.message}</p>}
      {o && (
        <>
          <Fields
            rows={[
              ['Khách', `${o.customerName} (${o.customerEmail})`],
              ['Trạng thái', o.orderStatus],
              ['Thanh toán', o.paymentStatus],
              ['Vận chuyển', o.shippingStatus],
              ['Nhận hàng', o.fulfillment],
              ['Địa chỉ', addr],
              ['Ghi chú', o.note],
              ['Ngày tạo', when(o.createdAt)],
            ]}
          />
          <table>
            <thead>
              <tr>
                <th>Sách</th>
                <th>SL</th>
                <th>Đơn giá</th>
                <th>Thành tiền</th>
              </tr>
            </thead>
            <tbody>
              {o.items.map((i) => (
                <tr key={i.orderItemId}>
                  <td>
                    {i.title}
                    {i.isGift ? ' 🎁' : ''}
                    <br />
                    <small>
                      {i.isbn} · {i.format}
                    </small>
                  </td>
                  <td>{i.quantity}</td>
                  <td>{money(i.unitPrice)}</td>
                  <td>{money(i.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Fields
            rows={[
              ['Tạm tính', money(o.subtotal)],
              ['Giảm giá', `${o.discountCode ? `${o.discountCode}: ` : ''}-${money(o.discountAmount)}`],
              ['Phí ship', money(o.shippingFee)],
              ['Tổng', <strong key="t">{money(o.totalAmount)}</strong>],
            ]}
          />
          {!!o.shipments.length && (
            <>
              <h4>Vận đơn</h4>
              <ul>
                {o.shipments.map((s, i) => (
                  <li key={i}>
                    {vi(s.direction)} · {vi(s.status)} · {s.ghnOrderCode ?? '—'} · {when(s.createdAt)}
                  </li>
                ))}
              </ul>
            </>
          )}
          {canManage && CANCELLABLE.includes(o.orderStatus) && (
            <div className="drawer-foot">
              {cancelling ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    cancel.mutate();
                  }}
                >
                  <textarea
                    required
                    minLength={3}
                    maxLength={255}
                    placeholder="Lý do hủy đơn (tối thiểu 3 ký tự)"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  {cancel.error && <p className="err">{cancel.error.message}</p>}
                  <div className="pager">
                    <button type="submit" className="danger" disabled={cancel.isPending}>
                      {cancel.isPending ? 'Đang hủy...' : 'Xác nhận hủy đơn'}
                    </button>
                    <button type="button" onClick={() => setCancelling(false)}>
                      Không hủy
                    </button>
                  </div>
                </form>
              ) : (
                <button className="danger" onClick={() => setCancelling(true)}>
                  Hủy đơn
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}
