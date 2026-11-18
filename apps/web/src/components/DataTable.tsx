import { useMemo, useState, type ReactNode } from 'react';
import { Icon } from './Icon';
import { Empty, Skeleton } from './ui';

/** `sort` makes a column sortable (click the header). Sorting is client-side on the loaded page. */
export interface Col<T> { head: string; cell: (row: T) => ReactNode; className?: string; sort?: (row: T) => string | number | null | undefined }
export function DataTable<T extends { id: string }>({ rows, cols, loading, onRow, empty }: { rows?: T[]; cols: Col<T>[]; loading?: boolean; onRow?: (r: T) => void; empty?: ReactNode }) {
  const [sort, setSort] = useState<{ i: number; dir: 1 | -1 } | null>(null);
  const sorted = useMemo(() => {
    if (!rows || !sort || !cols[sort.i]?.sort) return rows;
    const f = cols[sort.i].sort!;
    return [...rows].sort((a, b) => { const x = f(a) ?? '', y = f(b) ?? ''; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir; });
  }, [rows, sort, cols]);
  if (loading) return <Skeleton rows={5} />;
  if (!rows?.length) return <>{empty ?? <Empty />}</>;
  return (
    <div className="table-wrap"><table>
      <thead><tr>{cols.map((c, i) => c.sort
        ? <th key={i} aria-sort={sort?.i === i ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}><button className="th-sort" onClick={() => setSort(sort?.i === i ? (sort.dir === 1 ? { i, dir: -1 } : null) : { i, dir: 1 })}>{c.head}<Icon name={sort?.i === i ? (sort.dir === 1 ? 'chevronUp' : 'chevronDown') : 'chevronsUpDown'} size={12} /></button></th>
        : <th key={i}>{c.head}</th>)}</tr></thead>
      <tbody>{sorted!.map((r) => <tr key={r.id} className={onRow ? 'click' : ''} onClick={() => onRow?.(r)}>{cols.map((c, i) => <td key={i} className={c.className}>{c.cell(r)}</td>)}</tr>)}</tbody>
    </table></div>
  );
}
