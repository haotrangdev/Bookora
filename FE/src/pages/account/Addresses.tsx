import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import AddressForm from '../../components/AddressForm';
import { Badge, Card, Empty, Err, Loading, btn, btnGhost } from '../../components/ui';
import type { Address } from '../../types';
import { useDialogs } from '../../components/Dialogs';

const MAX = 10;

export default function Addresses() {
  const { confirm } = useDialogs();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['addresses'], queryFn: () => api<{ items: Address[] }>('/api/addresses') });
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const done = () => {
    setEditing(null);
    qc.invalidateQueries({ queryKey: ['addresses'] });
  };
  const act = useMutation({
    mutationFn: (v: { id: string; op: 'default' | 'confirm' | 'delete' }) =>
      v.op === 'delete' ? api(`/api/addresses/${v.id}`, { method: 'DELETE' }) : api(`/api/addresses/${v.id}/${v.op}`, { method: 'POST' }),
    onSuccess: done,
  });

  if (isLoading) return <Loading />;
  const list = data?.items ?? [];
  return (
    <div className="max-w-2xl">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Sổ địa chỉ</h1>
        {editing !== 'new' && (
          <button onClick={() => setEditing('new')} disabled={list.length >= MAX} className={btn}>
            + Thêm địa chỉ
          </button>
        )}
      </div>
      {list.length >= MAX && <p className="mb-3 text-sm text-stone-500">Đã đạt tối đa {MAX} địa chỉ, hãy xóa bớt trước khi thêm mới.</p>}
      {editing === 'new' && (
        <div className="mb-4">
          <AddressForm onCreated={done} onCancel={() => setEditing(null)} />
        </div>
      )}
      {!list.length && editing !== 'new' && <Empty>Chưa có địa chỉ nào. Thêm địa chỉ để thanh toán nhanh hơn.</Empty>}
      <div className="space-y-2">
        {list.map((a) =>
          editing === a.addressId ? (
            <AddressForm key={a.addressId} initial={a} onCreated={done} onCancel={() => setEditing(null)} />
          ) : (
            <Card key={a.addressId}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p>
                    <b>{a.receiverName}</b> · {a.phone} {a.isDefault && <Badge tone="green">Mặc định</Badge>}
                  </p>
                  <p className="text-stone-600">{[a.detail, a.ward, a.district, a.province].filter(Boolean).join(', ')}</p>
                  {a.needsConfirm && (
                    <p className="mt-1 text-xs text-red-600">Địa giới hành chính đã thay đổi, vui lòng kiểm tra rồi xác nhận lại địa chỉ này.</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {a.needsConfirm && (
                    <button onClick={() => act.mutate({ id: a.addressId, op: 'confirm' })} className={btnGhost}>
                      Xác nhận lại
                    </button>
                  )}
                  {!a.isDefault && (
                    <button onClick={() => act.mutate({ id: a.addressId, op: 'default' })} className={btnGhost}>
                      Đặt mặc định
                    </button>
                  )}
                  <button onClick={() => setEditing(a.addressId)} className={btnGhost}>
                    Sửa
                  </button>
                  <button
                    onClick={async () => (await confirm('Xóa địa chỉ này?', { danger: true })) && act.mutate({ id: a.addressId, op: 'delete' })}
                    className={`${btnGhost} text-red-600`}
                  >
                    Xóa
                  </button>
                </div>
              </div>
            </Card>
          ),
        )}
      </div>
      <Err error={act.error} />
    </div>
  );
}
