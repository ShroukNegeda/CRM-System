import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ContractForm, previewContract, toPayload, type ContractValues } from '../components/ContractForm';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Badge, Button, Card, ClassBadge, Empty, Field, MaskedPhone, Money, PageHeader, Skeleton, Status, Tabs, useToast } from '../components/ui';
import { get, mediaUrl, patch, post, upload } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

export default function Files() { const { id } = useParams(); return id ? <FileDetail id={id} /> : <FileList />; }

function FileList() {
  const { t } = useT(); const label = useLabel(); const nav = useNavigate(); const [cls, setCls] = useState(''); const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['files', cls, search], queryFn: () => get('/files', { classification: cls, search, limit: 100 }) });
  return (
    <div>
      <PageHeader title={t('nav.files')} subtitle={t('filesSub')} />
      <div className="row" style={{ marginBottom: 14 }}>
        <div className="input-icon" style={{ width: 280 }}><Icon name="search" size={16} /><input placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        {['', 'FULLY_PAID', 'PARTIALLY_PAID', 'PAY_AFTER_APPROVAL'].map((k) => <Button key={k} small variant={cls === k ? 'primary' : undefined} onClick={() => setCls(k)}>{k ? label('cls', k) : t('all')}</Button>)}
      </div>
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} onRow={(f: any) => nav(`/files/${f.id}`)} empty={<Empty icon="file" />} cols={[
        { head: t('reference'), cell: (f: any) => <strong>{f.referenceNumber}</strong> }, { head: t('nav.customers'), cell: (f: any) => f.customer?.fullName }, { head: t('phone'), cell: (f: any) => <MaskedPhone value={f.customer?.phone} /> },
        { head: t('service'), cell: (f: any) => f.serviceType }, { head: t('total'), sort: (f: any) => Number(f.contract?.totalAmount ?? 0), cell: (f: any) => <Money v={f.contract?.totalAmount} /> }, { head: t('remaining'), sort: (f: any) => Number(f.contract?.remainingAmount ?? 0), cell: (f: any) => <Money v={f.contract?.remainingAmount} /> },
        { head: '', cell: (f: any) => <ClassBadge c={f.classification} /> }, { head: t('status'), cell: (f: any) => <Status kind="fs" value={f.status} /> }, { head: t('owner'), cell: (f: any) => f.salesOwner?.fullName ?? '—' },
      ]} /></Card>
    </div>
  );
}

function FileDetail({ id }: { id: string }) {
  const { t, errText, fmt } = useT(); const label = useLabel(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast(); const nav = useNavigate();
  const [tab, setTab] = useState<'contract' | 'timeline' | 'documents' | 'tasks'>('contract');
  const q = useQuery({ queryKey: ['file', id], queryFn: () => get(`/files/${id}`) }); const f = q.data?.data;
  const docs = useQuery({ queryKey: ['file-docs', id], queryFn: () => get(`/files/${id}/documents`), enabled: tab === 'documents' });
  const [v, setV] = useState<ContractValues | null>(null); const [reason, setReason] = useState(''); const [tr, setTr] = useState(''); const [docName, setDocName] = useState(''); const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (f?.contract) setV({ serviceAmount: f.contract.serviceAmount, translationRequired: f.contract.translationRequired, translationAmount: f.contract.translationAmount, paidAmount: f.contract.paidAmount }); }, [f?.contract?.version]); // eslint-disable-line
  const refresh = () => { qc.invalidateQueries({ queryKey: ['file', id] }); qc.invalidateQueries({ queryKey: ['files'] }); };
  const save = useMutation({ mutationFn: () => patch(`/files/${id}/contract`, { ...toPayload(v!), reason: reason || undefined }), onSuccess: () => { toast(t('saved')); refresh(); }, onError: (e) => toast(errText(e), true) });
  const pay = useMutation({ mutationFn: () => post(`/files/${id}/payment-request`), onSuccess: () => { toast(t('paymentSent')); refresh(); }, onError: (e) => toast(errText(e), true) });
  const addTr = useMutation({ mutationFn: () => post(`/files/${id}/contract/line-items`, { type: 'TRANSLATION', amount: Number(tr) }), onSuccess: () => { setTr(''); toast(t('saved')); refresh(); }, onError: (e) => toast(errText(e), true) });
  const up = useMutation({ mutationFn: (file: File) => { const fd = new FormData(); fd.append('file', file); fd.append('name', docName || file.name); return upload(`/files/${id}/documents`, fd); }, onSuccess: () => { setDocName(''); if (fileRef.current) fileRef.current.value = ''; qc.invalidateQueries({ queryKey: ['file-docs', id] }); qc.invalidateQueries({ queryKey: ['file', id] }); }, onError: (e) => toast(errText(e), true) });
  if (q.isLoading || !f) return <Card><Skeleton rows={6} /></Card>;
  const preSubmission = ['DRAFT', 'AWAITING_PAYMENT'].includes(f.status);
  const canEdit = preSubmission ? can('contract.edit') : can('contract.price.edit');
  const cur = f.contract.currency;
  return (
    <div>
      <PageHeader title={f.referenceNumber} subtitle={`${f.customer?.fullName ?? ''} · ${f.serviceType}`} actions={<>
        <Button onClick={() => nav('/files')}><Icon name="back" size={16} />{t('back')}</Button>
        {can('payment.request.send') && preSubmission && <Button variant="primary" disabled={pay.isPending} onClick={() => pay.mutate()}><Icon name="send" size={16} />{t('sendPayment')}</Button>}</>} />
      <div className="row" style={{ marginBottom: 16 }}><ClassBadge c={f.classification} /><Status kind="fs" value={f.status} /></div>
      <div className="grid cols-2">
        <Card><dl className="kv"><dt>{t('nav.customers')}</dt><dd>{f.customer?.fullName}</dd><dt>{t('phone')}</dt><dd><MaskedPhone value={f.customer?.phone} /></dd><dt>{t('service')}</dt><dd>{f.serviceType}</dd><dt>{t('salesOwner')}</dt><dd>{f.salesOwner?.fullName ?? '—'}</dd><dt>{t('team')}</dt><dd>{f.team?.name}</dd></dl></Card>
        <Card><dl className="kv"><dt>{t('serviceAmount')}</dt><dd><Money v={f.contract.serviceAmount} cur={cur} /></dd><dt>{t('translationFee')}</dt><dd><Money v={f.contract.translationAmount} cur={cur} /></dd><dt>{t('total')}</dt><dd><strong><Money v={f.contract.totalAmount} cur={cur} /></strong></dd><dt>{t('paid')}</dt><dd><Money v={f.contract.paidAmount} cur={cur} /></dd><dt>{t('remaining')}</dt><dd><strong><Money v={f.contract.remainingAmount} cur={cur} /></strong></dd><dt>{t('commissionBase')}</dt><dd><Money v={f.contract.commissionBase} cur={cur} /></dd></dl></Card>
      </div>
      <div style={{ marginTop: 20 }}>
        <Tabs value={tab} onChange={setTab} tabs={[['contract', t('contract')], ['timeline', t('timeline')], ['documents', t('documents')], ['tasks', t('tasks')]]} />
        {tab === 'contract' && (<div className="grid cols-2">
          {canEdit && v && <Card title={t('edit')}><ContractForm value={v} onChange={setV} />
            {!preSubmission && <div style={{ marginTop: 14 }}><Field label={t('reasonRequired')}><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>}
            <Button variant="primary" disabled={previewContract(v).invalid || save.isPending || (!preSubmission && reason.length < 3)} onClick={() => save.mutate()}>{t('save')}</Button></Card>}
          {can('contract.line.add_translation') && !preSubmission && <Card title={t('addTranslationTitle')}><p className="muted" style={{ marginTop: 0 }}>{t('addTranslationHint')}</p>
            <Field label={t('translationFee')}><input type="number" min="0" value={tr} onChange={(e) => setTr(e.target.value)} dir="ltr" /></Field><Button variant="primary" disabled={!(Number(tr) > 0) || addTr.isPending} onClick={() => addTr.mutate()}>{t('add')}</Button></Card>}
          <Card title={t('items')}>{f.contract.lineItems.map((l: any) => <div key={l.id} className="row between" style={{ padding: '6px 0' }}><span>{l.label} <Badge>{label('li', l.type)}</Badge></span><Money v={l.amount} cur={cur} /></div>)}</Card>
        </div>)}
        {tab === 'timeline' && <div className="grid cols-2">
          <Card title={t('timeline')}><div className="timeline">{f.events.map((e: any) => <div key={e.id} className="ev"><strong>{t(`ev.${e.type}`, e.type)}</strong> {e.isAutomatic && <Badge tone="warn">{t('automatic')}</Badge>}<div className="muted small">{fmt.dateTime(e.at)}{e.fromValue || e.toValue ? ` · ${e.fromValue ? label('fs', e.fromValue) + ' → ' : ''}${e.toValue ? label('fs', e.toValue) : ''}` : ''}</div></div>)}</div></Card>
          <Card title={t('responsibility')}><div className="timeline">{f.assignments.map((a: any) => <div key={a.id} className="ev"><strong>{a.role}</strong><div className="muted small">{a.fromUserId ?? '—'} → {a.toUserId} · {fmt.dateTime(a.at)}</div>{a.reason && <div className="muted small">{a.reason}</div>}</div>)}</div></Card>
        </div>}
        {tab === 'documents' && <div className="grid cols-2">
          {(can('file.create') || can('operations.manage')) && <Card title={t('uploadDocument')}><Field label={t('documentName')}><input value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="Passport / جواز السفر" /></Field><input ref={fileRef} type="file" onChange={(e) => e.target.files?.[0] && up.mutate(e.target.files[0])} /></Card>}
          <Card title={t('documents')} pad={false}>{docs.isLoading ? <Skeleton rows={3} /> : !docs.data?.data?.length ? <Empty icon="file" text={t('noDocuments')} /> : docs.data.data.map((d: any) => <div key={d.id} className="row between" style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}><span className="row"><Icon name="file" />{d.name}<span className="muted small">{fmt.dateTime(d.updatedAt)}</span></span>{d.url && <a className="btn sm" href={mediaUrl(d.url)} target="_blank" rel="noreferrer"><Icon name="download" size={15} />{t('open')}</a>}</div>)}</Card>
        </div>}
        {tab === 'tasks' && <Card pad={false}>{f.tasks.length ? f.tasks.map((x: any) => <div key={x.id} className="row between" style={{ padding: '12px 18px', borderBottom: '1px solid var(--border)' }}><span>{x.title}</span><Status kind="ts" value={x.status} /></div>) : <Empty icon="check" />}</Card>}
      </div>
    </div>
  );
}
