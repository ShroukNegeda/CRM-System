import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Badge, Button, Card, Empty, Field, Modal, PageHeader, Status, useToast } from '../components/ui';
import { get, patch, post } from '../lib/api';
import { useLabel, useT } from '../lib/i18n';

export default function Channels() {
  const { t, errText, fmt } = useT(); const label = useLabel(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['channels'], queryFn: () => get('/channels') }); const teams = useQuery({ queryKey: ['teams'], queryFn: () => get('/teams') });
  const info = useQuery({ queryKey: ['wh-info'], queryFn: () => get('/channels/webhook-info') }); const failed = useQuery({ queryKey: ['wh-failed'], queryFn: () => get('/channels/webhook-events/failed') });
  const [open, setOpen] = useState(false); const [v, setV] = useState({ channel: 'MESSENGER', displayName: '', externalId: '', accessToken: '', teamId: '' });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['channels'] }); qc.invalidateQueries({ queryKey: ['wh-failed'] }); };
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok); refresh(); } catch (e) { toast(errText(e), true); } };
  const i = info.data?.data;
  return (
    <div>
      <PageHeader title={t('nav.channels')} subtitle={t('channelsSub')} actions={<Button variant="primary" onClick={() => setOpen(true)}><Icon name="plus" size={16} />{t('addChannel')}</Button>} />
      {i && <Card title={<span className="row">{t('webhookUrls')} <Badge tone={i.mode === 'live' ? 'ok' : 'warn'}>{i.mode}</Badge></span>}><div className="ltr muted" style={{ wordBreak: 'break-all' }}>POST {i.callbackPaths.whatsapp} · POST {i.callbackPaths.messenger} · GET {i.callbackPaths.verify}</div></Card>}
      <div style={{ height: 16 }} />
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} empty={<Empty icon="plug" />} cols={[
        { head: t('name'), cell: (c: any) => <strong>{c.displayName}</strong> }, { head: t('type'), cell: (c: any) => <Badge tone="info">{label('ch', c.channel)}</Badge> }, { head: t('externalId'), cell: (c: any) => <code>{c.externalId}</code> },
        { head: t('receivingTeam'), cell: (c: any) => c.team?.name }, { head: 'Token', cell: (c: any) => c.hasToken ? <Badge tone="ok"><Icon name="lock" size={13} /></Badge> : '—' }, { head: t('status'), cell: (c: any) => <Status kind="chs" value={c.status} /> },
        { head: '', cell: (c: any) => <div className="row"><Button small onClick={() => run(async () => { const r = await post(`/channels/${c.id}/test`); if (!r.data.ok) throw new Error('Connection failed'); }, '✓')}>{t('testConnection')}</Button>
          <Button small onClick={() => run(() => patch(`/channels/${c.id}`, { status: c.status === 'DISABLED' ? 'ACTIVE' : 'DISABLED' }))}>{c.status === 'DISABLED' ? t('enable') : t('disable')}</Button></div> },
      ]} /></Card>
      <div style={{ height: 16 }} />
      <Card title={`${t('failedEvents')} (${failed.data?.data?.length ?? 0})`} pad={false}><DataTable rows={failed.data?.data} empty={<Empty icon="ok" text={t('noFailed')} />} cols={[
        { head: t('type'), cell: (e: any) => e.provider }, { head: t('reason'), cell: (e: any) => <span className="muted small">{e.error}</span> }, { head: t('attempts'), cell: (e: any) => e.attempts }, { head: t('date'), cell: (e: any) => fmt.dateTime(e.receivedAt) },
        { head: '', cell: (e: any) => <Button small onClick={() => run(() => post(`/channels/webhook-events/${e.id}/retry`), '✓')}><Icon name="refresh" size={15} />{t('retry')}</Button> },
      ]} /></Card>
      {open && <Modal title={t('addChannel')} onClose={() => setOpen(false)}>
        <Field label={t('type')}><select value={v.channel} onChange={(e) => setV({ ...v, channel: e.target.value })}><option value="MESSENGER">{label('ch', 'MESSENGER')} (Facebook)</option><option value="WHATSAPP">{label('ch', 'WHATSAPP')}</option></select></Field>
        <Field label={t('name')}><input value={v.displayName} onChange={(e) => setV({ ...v, displayName: e.target.value })} /></Field>
        <Field label={t('externalId')}><input value={v.externalId} onChange={(e) => setV({ ...v, externalId: e.target.value })} dir="ltr" /></Field>
        <Field label={t('accessToken')}><input type="password" autoComplete="off" value={v.accessToken} onChange={(e) => setV({ ...v, accessToken: e.target.value })} dir="ltr" /></Field>
        <Field label={t('receivingTeam')}><select value={v.teamId} onChange={(e) => setV({ ...v, teamId: e.target.value })}><option value="">{t('selectPlaceholder')}</option>{(teams.data?.data ?? []).filter((x: any) => x.department.type === 'SALES').map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <div className="row end"><Button onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={!v.displayName || !v.externalId || !v.teamId} onClick={() => run(async () => { await post('/channels', { ...v, accessToken: v.accessToken || undefined }); setOpen(false); })}>{t('create')}</Button></div></Modal>}
    </div>
  );
}
