import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import type { Address } from '../types';
import AddressForm from './AddressForm';

function useAddresses() {
  return useQuery({ queryKey: ['addresses'], queryFn: () => api<{ items: Address[] }>('/api/addresses') });
}

export default function AddressPicker({ value, onChange }: { value?: string; onChange: (id: string) => void }) {
  const qc = useQueryClient();
  const { data } = useAddresses();
  const [adding, setAdding] = useState(false);
  const list = data?.items ?? [];
  const chosen = value ?? list[0]?.addressId;
  return (
    <div>
      {list.map((a) => (
        <label key={a.addressId} className="mb-2 flex items-start gap-2 rounded border bg-white p-3 text-sm">
          <input type="radio" checked={chosen === a.addressId} onChange={() => onChange(a.addressId)} className="mt-1" />
          <span>
            <b>{a.receiverName}</b> · {a.phone}
            <br />
            {[a.detail, a.ward, a.district, a.province].filter(Boolean).join(', ')}
            {a.needsConfirm && (
              <span className="mt-1 block text-xs text-red-600">
                Địa chỉ cần xác nhận lại trong{' '}
                <Link to="/account/addresses" className="underline">
                  sổ địa chỉ
                </Link>
                .
              </span>
            )}
          </span>
        </label>
      ))}
      {adding || !list.length ? (
        <AddressForm
          onCreated={(a) => {
            qc.invalidateQueries({ queryKey: ['addresses'] });
            onChange(a.addressId);
            setAdding(false);
          }}
          onCancel={list.length ? () => setAdding(false) : undefined}
        />
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="text-sm text-amber-700">
          + Thêm địa chỉ mới
        </button>
      )}
    </div>
  );
}
