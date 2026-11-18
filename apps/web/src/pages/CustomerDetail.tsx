import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DataTable } from '../components/DataTable';
import { Avatar, Badge, Button, Card, ClassBadge, Empty, Field, MaskedPhone, Modal, PageHeader, Skeleton, Status, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { get, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

export default function CustomerDetail() {
  const { id } = useParams(); const { t, errText, fmt } = useT(); const label = useLabel(); const { can } = useAuth(); const nav = useNavigate(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['customer', id], queryFn: () => get(`/customers/${id}`) });
  const [edit, setEdit] = useState(false); const [merge, setMerge] = useState(false);
  const c = q.data?.data;
  if (q.isLoading || !c) return <Card><Skeleton rows={5} /></Card>;
  return (
    <div>
      <PageHeader title={c.fullName} subtitle={`${t('nav.customers')} · ${fmt.date(c.createdAt)}`} actions={<>
        <Button onClick={() => nav('/customers')}><Icon name="back" size={16} />{t('back')}</Button>
        {can('customer.update') && <Button onClick={() => setEdit(true)}><Icon name="edit" size={16} />{t('edit')}</Button>}
        {can('conversation.assign') && <Button onClick={() => setMerge(true)}><Icon name="swap" size={16} />{t('merge')}</Button>}</>} />
      <div className="grid cols-2" style={{ marginBottom: 16 }}>
        <Card><div className="row" style={{ marginBottom: 14 }}><Avatar name={c.fullName} size="lg" /><div><strong style={{ fontSize: 17 }}>{c.fullName}</strong><div><MaskedPhone value={c.phone} /></div></div></div>
          <dl className="kv"><dt>{t('email')}</dt><dd>{c.email ?? '—'}</dd><dt>{t('nationality')}</dt><dd>{c.nationality ?? '—'}</dd><dt>{t('owner')}</dt><dd>{c.owner?.fullName ?? '—'}</dd><dt>{t('notes')}</dt><dd>{c.notes ?? '—'}</dd></dl></Card>
        <Card title={t('conversations')} pad={false}>{c.conversations.length ? c.conversations.map((v: any) => <div key={v.id} className="row between" style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}><span><Badge tone="info">{label('ch', v.channelAccount.channel)}</Badge> {v.channelAccount.displayName}</span><Link to="/inbox" className="btn sm">{t('openConversation')}</Link></div>) : <Empty icon="chat" />}</Card>
      </div>
      <Card title={t('customerFiles')} pad={false}><DataTable rows={c.files} onRow={(f: any) => nav(`/files/${f.id}`)} empty={<Empty icon="file" />} cols={[
        { head: t('reference'), cell: (f: any) => <strong>{f.referenceNumber}</strong> }, { head: t('service'), cell: (f: any) => f.serviceType }, { head: '', cell: (f: any) => <ClassBadge c={f.classification} /> }, { head: t('status'), cell: (f: any) => <Status kind="fs" value={f.status} /> },
      ]} /></Card>
      {edit && <EditModal c={c} onClose={() => setEdit(false)} onSaved={() => { qc.invalidateQueries({ queryKey: ['customer', id] }); setEdit(false); }} />}
      {merge && <MergeModal id={c.id} onClose={() => setMerge(false)} onDone={() => { toast(t('saved')); nav('/customers'); }} err={(e) => toast(errText(e), true)} />}
    </div>
  );
}
function EditModal({ c, onClose, onSaved }: { c: any; onClose: () => void; onSaved: () => void }) {
  const { t, errText } = useT(); const toast = useToast(); const [v, setV] = useState({ fullName: c.fullName, email: c.email ?? '', nationality: c.nationality ?? '', notes: c.notes ?? '' });
  return (
    <Modal title={t('edit')} onClose={onClose}>
      <Field label={t('name')}><input value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} /></Field>
      <Field label={t('email')}><input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} dir="ltr" /></Field>
      <Field label={t('nationality')}><input value={v.nationality} onChange={(e) => setV({ ...v, nationality: e.target.value })} /></Field>
      <Field label={t('notes')}><textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
      <div className="row end"><Button onClick={onClose}>{t('cancel')}</Button><Button variant="primary" onClick={async () => { try { await patch(`/customers/${c.id}`, { fullName: v.fullName, email: v.email || null, nationality: v.nationality || null, notes: v.notes || null }); onSaved(); } catch (e) { toast(errText(e), true); } }}>{t('save')}</Button></div>
    </Modal>
  );
}
function MergeModal({ id, onClose, onDone, err }: { id: string; onClose: () => void; onDone: () => void; err: (e: unknown) => void }) {
  const { t } = useT(); const list = useQuery({ queryKey: ['customers', 'merge'], queryFn: () => get('/customers', { limit: 100 }) }); const [to, setTo] = useState('');
  return (
    <Modal title={t('merge')} onClose={onClose}>
      <p className="muted">{t('mergeHint')}</p>
      <Field label={t('mergeInto')}><select value={to} onChange={(e) => setTo(e.target.value)}><option value="">{t('selectPlaceholder')}</option>{(list.data?.data ?? []).filter((x: any) => x.id !== id).map((x: any) => <option key={x.id} value={x.id}>{x.fullName}</option>)}</select></Field>
      <div className="row end"><Button onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={!to} onClick={async () => { try { await post(`/customers/${id}/merge`, { intoCustomerId: to }); onDone(); } catch (e) { err(e); } }}>{t('confirm')}</Button></div>
    </Modal>
  );
}
