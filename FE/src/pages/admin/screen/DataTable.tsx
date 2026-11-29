import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type SortingState, type VisibilityState } from '@tanstack/react-table';
import { useDebounce } from 'use-debounce';
import { get, type Paged } from '../../../api';

type Props<T> = {
  endpoint: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tanstack: giá trị cột khác kiểu nhau
  columns: ColumnDef<T, any>[];
  filters?: Record<string, string>;
  initialSort?: SortingState;
  searchable?: boolean;
  pageSizes?: number[];
  onRowClick?: (row: T) => void;
  selection?: { id: (row: T) => string; enabled?: (row: T) => boolean; selected: Map<string, T>; onChange: (next: Map<string, T>) => void };
  toolbar?: React.ReactNode;
  columnFilter?: (columnId: string) => React.ReactNode;
  storageKey?: string;
};

const loadHidden = (key?: string): VisibilityState => {
  try {
    return key ? JSON.parse(localStorage.getItem(`cols:${key}`) ?? '{}') : {};
  } catch {
    return {};
  }
};

const saveHidden = (key: string, v: VisibilityState) => {
  try {
    localStorage.setItem(`cols:${key}`, JSON.stringify(v));
  } catch {
    return;
  }
};

export function DataTable<T>({
  endpoint,
  columns,
  filters = {},
  initialSort = [],
  searchable = true,
  pageSizes = [20, 50, 100],
  onRowClick,
  selection,
  toolbar,
  columnFilter,
  storageKey,
}: Props<T>) {
  const [pageSize, setPageSize] = useState(pageSizes[0]);
  const [sorting, setSorting] = useState<SortingState>(initialSort);
  const [search, setSearch] = useState('');
  const [q] = useDebounce(search, 300);
  const [visibility, setVisibility] = useState<VisibilityState>(() => loadHidden(storageKey));
  const filterKey = JSON.stringify(filters);
  const sort = sorting[0] && `${sorting[0].desc ? '-' : ''}${sorting[0].id}`;

  const key = JSON.stringify([q, sort, pageSize, filterKey]);
  const [pg, setPg] = useState({ key, page: 1 });
  const page = pg.key === key ? pg.page : 1;
  const setPage = (n: number) => setPg({ key, page: n });

  const { data, isFetching, error } = useQuery({
    queryKey: [endpoint, page, pageSize, sort, q, filterKey],
    queryFn: async () => {
      const r = await get<Paged<T> | T[]>(endpoint, { page, pageSize, sort, q, ...filters });
      return Array.isArray(r) ? { items: r, page: 1, pageSize: r.length, total: r.length, totalPages: 1 } : r;
    },
    placeholderData: keepPreviousData,
  });

  const table = useReactTable({
    data: data?.items ?? [],
    columns,
    state: { sorting, columnVisibility: visibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: (u) =>
      setVisibility((prev) => {
        const next = typeof u === 'function' ? u(prev) : u;
        if (storageKey) saveHidden(storageKey, next);
        return next;
      }),
    manualSorting: true,
    manualPagination: true,
    enableSortingRemoval: true,
    pageCount: data?.totalPages ?? -1,
    getCoreRowModel: getCoreRowModel(),
  });

  const hideable = table.getAllLeafColumns().filter((c) => c.getCanHide());
  const shown = hideable.filter((c) => c.getIsVisible()).length;
  const rows = data?.items ?? [];
  const hasColFilters = !!columnFilter && table.getVisibleLeafColumns().some((c) => columnFilter(c.id));
  const pickable = selection ? rows.filter((r) => selection.enabled?.(r) ?? true) : [];
  const allPicked = pickable.length > 0 && pickable.every((r) => selection!.selected.has(selection!.id(r)));
  const toggle = (rs: T[], on: boolean) => {
    const next = new Map(selection!.selected);
    rs.forEach((r) => (on ? next.set(selection!.id(r), r) : next.delete(selection!.id(r))));
    selection!.onChange(next);
  };

  return (
    <div className="dt">
      <div className="toolbar">
        {searchable && <input placeholder="Tìm kiếm..." value={search} onChange={(e) => setSearch(e.target.value)} />}
        {toolbar}
        <details className="colmenu">
          <summary>
            Cột ({shown}/{hideable.length})
          </summary>
          <div className="colmenu-list">
            {hideable.map((c) => (
              <label key={c.id}>
                <input type="checkbox" checked={c.getIsVisible()} disabled={c.getIsVisible() && shown <= 1} onChange={c.getToggleVisibilityHandler()} />
                {String(c.columnDef.header ?? c.id)}
              </label>
            ))}
            {shown < hideable.length && (
              <button type="button" onClick={() => table.toggleAllColumnsVisible(true)}>
                Hiện tất cả
              </button>
            )}
          </div>
        </details>
      </div>
      {error && <p className="err">{error.message}</p>}
      <table style={{ opacity: isFetching ? 0.6 : 1 }}>
        <thead>
          {table.getHeaderGroups().map((g) => (
            <tr key={g.id}>
              {selection && (
                <th className="sel">
                  <input
                    type="checkbox"
                    aria-label="Chọn cả trang"
                    disabled={!pickable.length}
                    checked={allPicked}
                    onChange={(e) => toggle(pickable, e.target.checked)}
                  />
                </th>
              )}
              {g.headers.map((h) => (
                <th key={h.id} onClick={h.column.getToggleSortingHandler()} style={{ cursor: h.column.getCanSort() ? 'pointer' : 'default' }}>
                  {flexRender(h.column.columnDef.header, h.getContext())}
                  {{ asc: ' ▲', desc: ' ▼' }[h.column.getIsSorted() as string]}
                </th>
              ))}
            </tr>
          ))}
          {hasColFilters && (
            <tr className="colfilters">
              {selection && <th />}
              {table.getVisibleLeafColumns().map((c) => (
                <th key={c.id}>{columnFilter!(c.id)}</th>
              ))}
            </tr>
          )}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((r) => (
            <tr key={r.id} className={onRowClick ? 'clickable' : ''} onClick={() => onRowClick?.(r.original)}>
              {selection && (
                <td className="sel" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label="Chọn dòng"
                    disabled={!(selection.enabled?.(r.original) ?? true)}
                    checked={selection.selected.has(selection.id(r.original))}
                    onChange={(e) => toggle([r.original], e.target.checked)}
                  />
                </td>
              )}
              {r.getVisibleCells().map((c) => (
                <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>
              ))}
            </tr>
          ))}
          {data && !data.items.length && (
            <tr>
              <td colSpan={table.getVisibleLeafColumns().length + (selection ? 1 : 0)}>Không có dữ liệu</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="pager">
        <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Trước
        </button>
        <span>
          {page} / {data?.totalPages ?? 1} ({data?.total ?? 0} dòng)
        </span>
        <button disabled={page >= (data?.totalPages ?? 1)} onClick={() => setPage(page + 1)}>
          Sau
        </button>
        <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
          {pageSizes.map((s) => (
            <option key={s} value={s}>
              {s} / trang
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
