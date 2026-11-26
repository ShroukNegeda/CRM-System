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
  const [open, setOpen] = useState(false); const [editingId, setEditingId] = useState<string | null>(null); const [health, setHealth] = useState<Record<string, any>>({});
  const [v, setV] = useState({ channel: 'MESSENGER', displayName: '', externalId: '', wabaId: '', accessToken: '', verifyToken: '', teamId: '' });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['channels'] }); qc.invalidateQueries({ queryKey: ['wh-failed'] }); };
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok); refresh(); } catch (e) { toast(errText(e), true); } };
  const i = info.data?.data;
  return (
    <div>
      <PageHeader title={t('nav.channels')} subtitle={t('channelsSub')} actions={<Button variant="primary" onClick={() => setOpen(true)}><Icon name="plus" size={16} />{t('addChannel')}</Button>} />
      {i && <Card title={<span className="row">{t('webhookUrls')} <Badge tone={i.mode === 'live' ? 'warn' : 'danger'}>{i.mode === 'live' ? t('liveMode') : t('mockMode')}</Badge></span>}>
        <p>{i.mode === 'mock' ? t('metaMockWarning') : t('metaWebhookHelp')}</p>
        <div className="ltr" style={{ wordBreak: 'break-all' }}><strong>{i.callbackUrl ?? `https://<public-api-host>${i.callbackPath}`}</strong></div>
        <div className="muted small">{t('metaConfigHealth')}: {t(i.appIdConfigured ? 'configured' : 'missing')} · {t(i.appSecretConfigured ? 'configured' : 'missing')} · {t(i.verifyTokenConfigured ? 'configured' : 'missing')} · {i.graphVersion}</div>
      </Card>}
      <div style={{ height: 16 }} />
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} empty={<Empty icon="plug" />} cols={[
        { head: t('name'), cell: (c: any) => <strong>{c.displayName}</strong> }, { head: t('type'), cell: (c: any) => <Badge tone="info">{label('ch', c.channel)}</Badge> }, { head: t('externalId'), cell: (c: any) => <code>{c.externalId}</code> },
        { head: t('receivingTeam'), cell: (c: any) => c.team?.name }, { head: 'Token', cell: (c: any) => c.hasToken ? <Badge tone="ok"><Icon name="lock" size={13} /></Badge> : '—' }, { head: t('status'), cell: (c: any) => <Status kind="chs" value={c.status} /> },
        { head: '', cell: (c: any) => <div><div className="row"><Button small onClick={() => run(async () => { const r = await post(`/channels/${c.id}/test`); setHealth((x) => ({ ...x, [c.id]: r.data })); toast(t(r.data.ok ? 'metaChecksPassed' : 'metaChecksIncomplete')); })}>{t('testConnection')}</Button>
          {c.channel === 'MESSENGER' && i?.mode === 'live' && <Button small onClick={() => run(async () => { const r = await post(`/channels/${c.id}/subscribe`); setHealth((x) => ({ ...x, [c.id]: r.data })); }, t('messengerSubscribed'))}>{t('subscribeMessages')}</Button>}
          <Button small onClick={() => c.status !== 'ACTIVE' ? void run(async () => { const confirmedWebhookSubscription = c.channel === 'WHATSAPP' ? window.confirm(t('confirmWhatsAppWebhook')) : false; await post(`/channels/${c.id}/activate`, { confirmedWebhookSubscription }); const check = await get(`/channels/${c.id}/health`); setHealth((x) => ({ ...x, [c.id]: check.data })); }, t('enable')) : void run(() => patch(`/channels/${c.id}`, { status: 'DISABLED' }))}>{c.status !== 'ACTIVE' ? t('enable') : t('disable')}</Button>
          <Button small onClick={() => { setEditingId(c.id); setV({ channel: c.channel, displayName: c.displayName, externalId: c.externalId, wabaId: c.wabaId ?? '', accessToken: '', verifyToken: '', teamId: c.teamId }); setOpen(true); }}>{t('edit')}</Button></div>
          {health[c.id] && <div className="muted small" style={{ marginTop: 6 }}>{health[c.id].message}<br />{health[c.id].asset?.message} · {health[c.id].subscription?.message} · {health[c.id].appWebhook?.message}{[health[c.id].asset?.code, health[c.id].subscription?.code, health[c.id].appWebhook?.code].filter(Boolean).map((x: string) => ` · ${x}`)}</div>}</div> },
      ]} /></Card>
      <div style={{ height: 16 }} />
      <Card title={`${t('failedEvents')} (${failed.data?.data?.length ?? 0})`} pad={false}><DataTable rows={failed.data?.data} empty={<Empty icon="ok" text={t('noFailed')} />} cols={[
        { head: t('type'), cell: (e: any) => e.provider }, { head: t('reason'), cell: (e: any) => <span className="muted small">{e.error}</span> }, { head: t('attempts'), cell: (e: any) => e.attempts }, { head: t('date'), cell: (e: any) => fmt.dateTime(e.receivedAt) },
        { head: '', cell: (e: any) => <Button small onClick={() => run(() => post(`/channels/webhook-events/${e.id}/retry`), '✓')}><Icon name="refresh" size={15} />{t('retry')}</Button> },
      ]} /></Card>
      {open && <Modal title={t(editingId ? 'editChannel' : 'addChannel')} onClose={() => { setOpen(false); setEditingId(null); }}>
        <Field label={t('type')}><select value={v.channel} onChange={(e) => setV({ ...v, channel: e.target.value })}><option value="MESSENGER">{label('ch', 'MESSENGER')} (Facebook)</option><option value="WHATSAPP">{label('ch', 'WHATSAPP')}</option></select></Field>
        <Field label={t('name')}><input value={v.displayName} onChange={(e) => setV({ ...v, displayName: e.target.value })} /></Field>
        <Field label={t('externalId')}><input value={v.externalId} onChange={(e) => setV({ ...v, externalId: e.target.value })} dir="ltr" /></Field>
        {v.channel === 'WHATSAPP' && <Field label={t('wabaId')}><input value={v.wabaId} onChange={(e) => setV({ ...v, wabaId: e.target.value })} dir="ltr" /></Field>}
        <Field label={t('accessToken')}><input type="password" autoComplete="new-password" value={v.accessToken} onChange={(e) => setV({ ...v, accessToken: e.target.value })} dir="ltr" placeholder={editingId ? t('leaveTokenBlank') : ''} /></Field>
        <Field label={t('channelVerifyToken')}><input type="password" autoComplete="new-password" value={v.verifyToken} onChange={(e) => setV({ ...v, verifyToken: e.target.value })} dir="ltr" /></Field>
        <Field label={t('receivingTeam')}><select value={v.teamId} onChange={(e) => setV({ ...v, teamId: e.target.value })}><option value="">{t('selectPlaceholder')}</option>{(teams.data?.data ?? []).filter((x: any) => x.department.type === 'SALES').map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <div className="row end"><Button onClick={() => { setOpen(false); setEditingId(null); }}>{t('cancel')}</Button><Button variant="primary" disabled={!v.displayName || !v.externalId || !v.teamId || (v.channel === 'WHATSAPP' && !v.wabaId)} onClick={() => run(async () => { const body = { ...v, wabaId: v.wabaId || undefined, verifyToken: v.verifyToken || undefined, accessToken: v.accessToken || undefined }; if (editingId) await patch(`/channels/${editingId}`, body); else await post('/channels', body); setV({ ...v, accessToken: '', verifyToken: '' }); setOpen(false); setEditingId(null); })}>{t(editingId ? 'save' : 'create')}</Button></div></Modal>}
    </div>
  );
}
