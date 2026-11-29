import { useMemo, useState } from 'react';
import { createColumnHelper } from '@tanstack/react-table';
import { DataTable } from './DataTable';
import { ActionDialog } from './ActionDialog';
import { OrderDetail } from './OrderDetail';
import { VoucherDetail } from './VoucherDetail';
import { RefundBatchDialog } from './RefundBatchDialog';
import { download } from '../../../api';
import type { Action, Col, Screen } from './screens';
import { d, dt, vnd } from '../../../format';
import { vi } from '../../../labels';
import type { Row } from './types';

const fmt: Record<string, (v: unknown) => string> = {
  money: (v) => (v == null ? '' : vnd(Number(v))),
  date: (v) => (v ? d(String(v)) : ''),
  datetime: (v) => (v ? dt(String(v)) : ''),
  bool: (v) => (v ? '✓' : ''),
};

const helper = createColumnHelper<Row>();
const toColumn = (c: Col) =>
  helper.accessor((r) => r[c.key], {
    id: c.key,
    header: c.header,
    enableSorting: !!c.sortable,
    cell: (i) => (c.type ? fmt[c.type](i.getValue()) : vi(i.getValue())),
  });

const applies = (a: Action, row: Row) => Object.entries(a.when ?? {}).every(([k, vs]) => vs.includes(row[k]));

export function ScreenPage({ screen, permissions }: { screen: Screen; permissions: string[] }) {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [detailId, setDetailId] = useState<string>();
  const [selected, setSelected] = useState<Map<string, Row>>(new Map());
  const [batchOpen, setBatchOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportErr, setExportErr] = useState<string>();
  const [active, setActive] = useState<{ action: Action; row: Row }>();
  const allowed = useMemo(() => (screen.actions ?? []).filter((a) => permissions.includes(a.perm ?? screen.perm)), [screen, permissions]);
  const columns = useMemo(() => {
    const cols = screen.columns.map(toColumn);
    if (!allowed.length) return cols;
    return [
      ...cols,
      helper.display({
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="row-actions">
            {allowed
              .filter((a) => applies(a, row.original))
              .map((a) => (
                <button key={a.label} className={a.danger ? 'danger' : ''} onClick={() => setActive({ action: a, row: row.original })}>
                  {a.label}
                </button>
              ))}
          </div>
        ),
      }),
    ];
  }, [screen, allowed]);
  const idKey = screen.idKey ?? 'id';
  const canCreate = !!screen.create && permissions.includes(screen.create.perm ?? screen.perm);
  const batch = screen.batch === 'refund' && permissions.includes(screen.perm);
  const exportBatch = async () => {
    setExporting(true);
    setExportErr(undefined);
    try {
      await download('/api/admin/refunds/batch.xlsx', 'hoan-tien-theo-lo.xlsx');
    } catch (e) {
      setExportErr((e as Error).message);
    } finally {
      setExporting(false);
    }
  };
  const set = (name: string, v: string) => setFilters((f) => ({ ...f, [name]: v }));
  const colFilters = useMemo(
    () => new Map(screen.columns.filter((c) => c.filter).map((c) => [c.key, screen.columnFilters?.find((f) => f.name === c.filter)])),
    [screen],
  );
  const columnFilter = (id: string) => {
    const f = colFilters.get(id);
    if (!f) return null;
    return (
      <select value={filters[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)} aria-label={f.label}>
        <option value="">Tất cả</option>
        {f.options?.map((o) => (
          <option key={o} value={o}>
            {vi(o)}
          </option>
        ))}
      </select>
    );
  };
  const activeFilters = Object.values(filters).filter(Boolean).length;
  return (
    <>
      <div className="filters">
        {activeFilters > 0 && <button onClick={() => setFilters({})}>Xóa lọc ({activeFilters})</button>}
        {screen.filters?.map((f) =>
          f.type === 'date' ? (
            <input
              key={f.name}
              type="date"
              title={f.name === 'from' ? 'Từ ngày' : 'Đến ngày'}
              value={filters[f.name] ?? ''}
              onChange={(e) => set(f.name, e.target.value)}
            />
          ) : (
            <select key={f.name} value={filters[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)}>
              <option value="">{f.label}</option>
              {f.options?.map((o) => (
                <option key={o} value={o}>
                  {vi(o)}
                </option>
              ))}
            </select>
          ),
        )}
      </div>
      <DataTable<Row>
        key={screen.id}
        storageKey={screen.id}
        columnFilter={columnFilter}
        endpoint={screen.endpoint}
        columns={columns}
        filters={filters}
        searchable={screen.search !== false}
        initialSort={screen.sort ? [screen.sort] : []}
        onRowClick={screen.detail ? (r) => setDetailId(String(r[idKey])) : undefined}
        selection={
          batch ? { id: (r) => r[idKey], enabled: (r) => r.status === 'AWAITING_TRANSFER' && r.hasAccount, selected, onChange: setSelected } : undefined
        }
        toolbar={
          (batch || canCreate) && (
            <>
              {canCreate && <button onClick={() => setActive({ action: screen.create!, row: {} })}>+ {screen.create!.label}</button>}
              {batch && (
                <>
                  <button onClick={exportBatch} disabled={exporting}>
                    {exporting ? 'Đang tạo file...' : 'Tải file chuyển khoản theo lô (.xlsx)'}
                  </button>
                  <button disabled={!selected.size} onClick={() => setBatchOpen(true)}>
                    Xác nhận đã chuyển ({selected.size})
                  </button>
                  {!!selected.size && <button onClick={() => setSelected(new Map())}>Bỏ chọn</button>}
                  {exportErr && <span className="err">{exportErr}</span>}
                </>
              )}
            </>
          )
        }
      />
      {detailId && screen.detail === 'order' && (
        <OrderDetail orderId={detailId} canManage={permissions.includes('order.manage')} onClose={() => setDetailId(undefined)} />
      )}
      {detailId && screen.detail === 'voucher' && (
        <VoucherDetail voucherId={detailId} canWrite={permissions.includes('inventory.write')} onClose={() => setDetailId(undefined)} />
      )}
      {batchOpen && <RefundBatchDialog rows={[...selected.values()]} onClose={() => setBatchOpen(false)} onDone={() => setSelected(new Map())} />}
      {active && <ActionDialog action={active.action} row={active.row} endpoint={screen.endpoint} onClose={() => setActive(undefined)} />}
    </>
  );
}
