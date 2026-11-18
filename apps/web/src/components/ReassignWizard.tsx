import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { get, post } from '../lib/api';
import { useT } from '../lib/i18n';
import { Avatar, Badge, Button, Field, Modal, Segmented, Skeleton, useToast } from './ui';

/** Reassign a departing agent's customers: choose mode → preview distribution → confirm. History is always preserved by the server. */
export function ReassignWizard({ from, onClose, onDone }: { from: { id: string; fullName: string }; onClose: () => void; onDone: () => void }) {
  const { t, errText } = useT(); const toast = useToast();
  const [mode, setMode] = useState<'ALL' | 'BULK'>('ALL'); const [strategy, setStrategy] = useState<'EQUAL' | 'MANUAL'>('EQUAL');
  const [targets, setTargets] = useState<string[]>([]); const [manual, setManual] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<any>(null); const [busy, setBusy] = useState(false);
  const pending = useQuery({ queryKey: ['pending', from.id], queryFn: () => get(`/reassignment/pending/${from.id}`) });
  const users = useQuery({ queryKey: ['reassign-targets'], queryFn: () => get('/users', { status: 'ACTIVE', limit: 100 }) });
  const candidates = (users.data?.data ?? []).filter((u: any) => u.id !== from.id && u.department.type === 'SALES');
  const body = { fromUserId: from.id, mode, strategy: mode === 'ALL' ? 'MANUAL' : strategy, targetUserIds: targets, ...(mode === 'BULK' && strategy === 'MANUAL' ? { assignments: manual } : {}) };
  const toggle = (id: string) => { setPreview(null); setTargets(mode === 'ALL' ? [id] : targets.includes(id) ? targets.filter((x) => x !== id) : [...targets, id]); };
  const run = async (kind: 'preview' | 'execute') => {
    setBusy(true);
    try { const r = await post(`/reassignment/${kind}`, body); if (kind === 'preview') setPreview(r.data); else { toast(r.data.moved ? t('reassigned') : t('nothingToMove')); onDone(); onClose(); } }
    catch (e) { toast(errText(e), true); } finally { setBusy(false); }
  };
  const c = pending.data?.data?.counts;
  const counters: Array<[string, string]> = [['conversations', t('conversations')], ['customers', t('nav.customers')], ['files', t('customerFiles')], ['leads', t('nav.leads')], ['tasks', t('tasks')]];
  return (
    <Modal wide title={`${t('reassignTitle')} — ${from.fullName}`} onClose={onClose}>
      {pending.isLoading ? <Skeleton rows={3} /> : (<>
        <div className="muted small" style={{ marginBottom: 6 }}>{t('pendingWork')}</div>
        <div className="row" style={{ marginBottom: 16 }}>{c && counters.map(([k, l]) => <Badge key={k} tone={c[k] ? 'warn' : undefined}>{l}: {c[k]}</Badge>)}</div>
        <div className="row" style={{ marginBottom: 16 }}>
          <Segmented value={mode} onChange={(m) => { setMode(m); setPreview(null); setTargets(targets.slice(0, m === 'ALL' ? 1 : 50)); }} items={[['ALL', t('modeAll')], ['BULK', t('modeBulk')]]} />
          {mode === 'BULK' && <Segmented value={strategy} onChange={(s) => { setStrategy(s); setPreview(null); }} items={[['EQUAL', t('equalSplit')], ['MANUAL', t('manualSplit')]]} />}
        </div>
        <Field label={mode === 'ALL' ? t('moveTo') : t('distributeBetween')}>
          <div className="row">{candidates.map((u: any) => <label key={u.id} className={`btn sm ${targets.includes(u.id) ? 'primary' : ''}`} style={{ cursor: 'pointer' }}><input style={{ display: 'none' }} type={mode === 'ALL' ? 'radio' : 'checkbox'} name="target" checked={targets.includes(u.id)} onChange={() => toggle(u.id)} /><Avatar name={u.fullName} presence={u.presence} size="sm" />{u.fullName}</label>)}</div>
        </Field>
        {mode === 'BULK' && strategy === 'MANUAL' && targets.length > 0 && (
          <div className="card pad" style={{ marginBottom: 14 }}>{(pending.data?.data?.bundles ?? []).map((b: any) => (
            <div key={b.key} className="row between" style={{ marginBottom: 8 }}><span>{b.label} <span className="muted small">({b.conversations} {t('chats')} · {b.files})</span></span>
              <select className="auto" value={manual[b.key] ?? ''} onChange={(e) => { setManual({ ...manual, [b.key]: e.target.value }); setPreview(null); }}><option value="">—</option>{targets.map((id) => <option key={id} value={id}>{candidates.find((u: any) => u.id === id)?.fullName}</option>)}</select></div>))}</div>)}
        {preview && <div className="card pad" style={{ marginBottom: 14, background: 'var(--surface-2)' }}><strong>{t('preview')}</strong>
          {preview.distribution.map((d: any) => <div key={d.userId} className="row between" style={{ marginTop: 8 }}><span className="row"><Avatar name={d.fullName} size="sm" />{d.fullName}</span><span className="muted small">{d.conversations} {t('chats')} · {d.files} {t('customerFiles')} · {d.customers} {t('nav.customers')} · {d.tasks} {t('tasks')}</span></div>)}
          {preview.unmappedBundles.length > 0 && <p className="err">{preview.unmappedBundles.length} {t('notAssignedYet')}</p>}
          <p className="muted small" style={{ marginBottom: 0 }}>{t('historyKept')}</p></div>}
        <div className="row end"><Button disabled={!targets.length || busy} onClick={() => run('preview')}>{t('preview')}</Button><Button variant="primary" disabled={!preview || busy || preview.unmappedBundles.length > 0} onClick={() => run('execute')}>{t('confirmReassign')}</Button></div>
      </>)}
    </Modal>
  );
}
