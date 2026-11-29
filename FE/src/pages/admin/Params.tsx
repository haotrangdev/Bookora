import { useState } from 'react';
import { Err, Loading } from '../../components/ui';
import { dt } from '../../format';
import { Head, Mini, Table, useAct, useGet } from './kit';
import { useDialogs } from '../../components/Dialogs';

type Param = { paramKey: string; paramValue: string; description: string | null; updatedAt: string };

export default function AdminParams() {
  const { ask } = useDialogs();
  const [q, setQ] = useState('');
  const { data, error } = useGet<Param[]>(['params'], '/api/admin/parameters');
  const act = useAct('params');
  const edit = async (p: Param) => {
    const v = await ask({
      title: p.paramKey,
      message: `Hiện tại: ${p.paramValue}`,
      fields: [
        { name: 'value', label: 'Giá trị mới', required: true },
        { name: 'reason', label: 'Lý do thay đổi', required: true },
      ],
    });
    if (v)
      act.mutate({
        path: `/api/admin/parameters/${p.paramKey}`,
        method: 'PATCH',
        body: { value: /^-?\d+(\.\d+)?$/.test(v.value) ? Number(v.value) : v.value, reason: v.reason },
      });
  };
  const rows = data?.filter((p) => !q || `${p.paramKey} ${p.description}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Head title="Tham số hệ thống">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Lọc theo tên / mô tả" className="rounded border px-3 py-1 text-sm" />
      </Head>
      <Err error={error ?? act.error} />
      {!data && <Loading />}
      {rows && (
        <Table head={['Tham số', 'Giá trị', 'Mô tả', 'Cập nhật', '']}>
          {rows.map((p) => (
            <tr key={p.paramKey}>
              <td className="font-mono text-xs">{p.paramKey}</td>
              <td className="font-medium">{p.paramValue}</td>
              <td className="text-xs text-stone-600">{p.description}</td>
              <td className="text-xs">{dt(p.updatedAt)}</td>
              <td>
                <Mini onClick={() => edit(p)}>Sửa</Mini>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
