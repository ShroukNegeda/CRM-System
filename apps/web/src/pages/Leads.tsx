import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Avatar, Badge, Button, Card, Empty, MaskedPhone, PageHeader, Segmented, Skeleton, Status, useToast } from '../components/ui';
import { get, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

const STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'LOST'] as const;
export default function Leads() {
  const { t, errText, fmt } = useT(); const label = useLabel(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const [view, setView] = useState<'table' | 'board'>('table'); const [f, setF] = useState({ status: '', qualification: '' }); const [sel, setSel] = useState<string[]>([]);
  const [saved, setSaved] = useState<Array<{ name: string; f: { status: string; qualification: string } }>>(() => { try { return JSON.parse(localStorage.getItem('afandy.leadFilters') || '[]'); } catch { return []; } });
  const persist = (x: typeof saved) => { setSaved(x); localStorage.setItem('afandy.leadFilters', JSON.stringify(x)); }; // UI preference only, nothing sensitive
  const q = useQuery({ queryKey: ['leads', f], queryFn: () => get('/leads', { ...f, limit: 100 }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['leads'] });
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); refresh(); } catch (e) { toast(errText(e), true); } };
  const setQ = (id: string, qualification: string) => run(() => patch(`/leads/${id}`, { qualification }));
  const setS = (id: string, status: string) => run(() => patch(`/leads/${id}`, { status }));
  const convert = (id: string) => run(async () => { await post(`/leads/${id}/convert`, {}); toast(t('converted')); });
  const bulk = (qualification: string) => run(async () => { await post('/leads/bulk-qualify', { ids: sel, qualification }); setSel([]); });
  const rows: any[] = q.data?.data ?? [];
  const QSelect = ({ l }: { l: any }) => can('lead.update') ? <select className="auto" value={l.qualification} onChange={(e) => setQ(l.id, e.target.value)} onClick={(e) => e.stopPropagation()}>{['UNSET', 'POTENTIAL', 'NOT_POTENTIAL'].map((x) => <option key={x} value={x}>{label('q', x)}</option>)}</select> : <Status kind="q" value={l.qualification} />;
  return (
    <div>
      <PageHeader title={t('nav.leads')} subtitle={t('leadsSub')} actions={<Segmented value={view} onChange={setView} items={[['table', <><Icon name="list" size={15} />{t('viewTable')}</>], ['board', <><Icon name="columns" size={15} />{t('viewBoard')}</>]]} />} />
      <div className="row" style={{ marginBottom: 14 }}>
        <select className="auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">{t('status')}: {t('all')}</option>{STATUSES.map((s) => <option key={s} value={s}>{label('ls', s)}</option>)}</select>
        <select className="auto" value={f.qualification} onChange={(e) => setF({ ...f, qualification: e.target.value })}><option value="">{t('allQualifications')}</option>{['POTENTIAL', 'NOT_POTENTIAL', 'UNSET'].map((x) => <option key={x} value={x}>{label('q', x)}</option>)}</select>
        <select className="auto" aria-label={t('savedFilters')} value="" onChange={(e) => { const x = saved[Number(e.target.value)]; if (x) setF(x.f); }}>
          <option value="">{t('savedFilters')}{saved.length ? ` (${saved.length})` : ''}</option>{saved.map((x, i) => <option key={x.name} value={i}>{x.name}</option>)}
        </select>
        <Button small icon variant="ghost" title={t('saveFilter')} aria-label={t('saveFilter')} onClick={() => { const name = prompt(t('filterName')); if (name) persist([...saved.filter((x) => x.name !== name), { name, f }]); }}><Icon name="bookmark" size={15} /></Button>
        {saved.length > 0 && <Button small icon variant="ghost" title={t('delete')} aria-label={t('delete')} onClick={() => { const name = prompt(`${t('delete')}: ${saved.map((x) => x.name).join(' / ')}`); if (name) persist(saved.filter((x) => x.name !== name)); }}><Icon name="trash" size={15} /></Button>}
        {sel.length > 0 && can('lead.update') && <span className="row"><Badge tone="info">{sel.length} {t('selected')}</Badge><Button small onClick={() => bulk('POTENTIAL')}>{label('q', 'POTENTIAL')}</Button><Button small onClick={() => bulk('NOT_POTENTIAL')}>{label('q', 'NOT_POTENTIAL')}</Button></span>}
      </div>
      {q.isLoading ? <Card><Skeleton rows={5} /></Card> : view === 'table' ? (
        <Card pad={false}><DataTable rows={rows} cols={[
          { head: '', cell: (l: any) => <input type="checkbox" aria-label="select" checked={sel.includes(l.id)} onChange={(e) => setSel(e.target.checked ? [...sel, l.id] : sel.filter((x) => x !== l.id))} /> },
          { head: t('name'), cell: (l: any) => <span className="row"><Avatar name={l.contactName} size="sm" />{l.contactName ?? '—'}</span> }, { head: t('phone'), cell: (l: any) => <MaskedPhone value={l.phone} /> },
          { head: t('source'), cell: (l: any) => <><Badge tone="info">{label('ch', l.channel)}</Badge> <span className="muted small">{l.source}</span></> }, { head: t('owner'), cell: (l: any) => l.owner?.fullName ?? '—' },
          { head: t('status'), cell: (l: any) => <Status kind="ls" value={l.status} /> }, { head: t('qualification'), cell: (l: any) => <QSelect l={l} /> }, { head: t('created'), cell: (l: any) => fmt.date(l.createdAt) },
          { head: '', cell: (l: any) => <span className="row"><Link to={`/inbox`} className="btn sm ghost"><Icon name="chat" size={15} /></Link>{can('lead.update') && l.status !== 'CONVERTED' && <Button small onClick={() => convert(l.id)}>{t('convert')}</Button>}</span> },
        ]} empty={<Empty icon="target" />} /></Card>
      ) : (
        <div className="board">{STATUSES.map((s) => { const col = rows.filter((l) => l.status === s); return (
          <div key={s} className="col-k"><h4><span>{label('ls', s)}</span><Badge>{col.length}</Badge></h4>
            {col.map((l) => (
              <div key={l.id} className="kcard">
                <div className="row between"><span className="row"><Avatar name={l.contactName} size="sm" /><strong>{l.contactName ?? '—'}</strong></span><Badge tone="info">{label('ch', l.channel)}</Badge></div>
                <div className="muted small" style={{ margin: '6px 0' }}><MaskedPhone value={l.phone} /> · {l.source}</div>
                <div className="row" style={{ gap: 6 }}><QSelect l={l} />{can('lead.update') && <select className="auto" aria-label={t('status')} value={l.status === 'CONVERTED' ? 'CONVERTED' : l.status} disabled={l.status === 'CONVERTED'} onChange={(e) => setS(l.id, e.target.value)}>{STATUSES.filter((x) => x !== 'CONVERTED' || l.status === 'CONVERTED').map((x) => <option key={x} value={x}>{label('ls', x)}</option>)}</select>}</div>
              </div>))}
            {!col.length && <div className="muted small" style={{ textAlign: 'center', padding: 16 }}>—</div>}
          </div>); })}</div>
      )}
    </div>
  );
}
