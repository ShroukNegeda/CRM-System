import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Avatar, Badge, Button, Card, Empty, PageHeader, useToast } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

/** Leader board: who is connected, who is in a chat, who is free, reply times, slow responders, and help requests. */
export default function Presence() {
  const { t, fmt, errText } = useT(); const label = useLabel(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['presence'], queryFn: () => get('/presence/team'), refetchInterval: 15_000 });
  const help = useQuery({ queryKey: ['help'], queryFn: () => get('/help-requests'), enabled: can('conversation.help.handle'), refetchInterval: 15_000 });
  const act = async (id: string, action: 'accept' | 'resolve', takeOver = false) => { try { await post(`/help-requests/${id}/${action}`, { takeOver }); qc.invalidateQueries({ queryKey: ['help'] }); qc.invalidateQueries({ queryKey: ['conversations'] }); } catch (e) { toast(errText(e), true); } };
  const open = (help.data?.data ?? []).filter((h: any) => h.status !== 'RESOLVED');
  return (
    <div>
      <PageHeader title={t('nav.presence')} />
      {can('conversation.help.handle') && <Card title={<span className="row"><Icon name="headset" />{t('helpRequests')} <Badge tone={open.length ? 'danger' : 'ok'}>{open.length}</Badge></span>}>
        {!open.length ? <span className="muted">{t('noHelp')}</span> : <div className="stack">{open.map((h: any) => <div key={h.id} className="row between"><span>{h.note ?? '—'} <span className="muted small">{fmt.dateTime(h.requestedAt)}</span></span>
          <span className="row">{h.status === 'OPEN' && <Button small onClick={() => act(h.id, 'accept')}>{t('accept')}</Button>}<Button small onClick={() => act(h.id, 'accept', true)}>{t('takeOver')}</Button><Button small variant="primary" onClick={() => act(h.id, 'resolve')}>{t('resolve')}</Button></span></div>)}</div>}
      </Card>}
      <div style={{ height: 16 }} />
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} empty={<Empty icon="activity" />} cols={[
        { head: t('employee'), cell: (m: any) => <span className="row"><Avatar name={m.fullName} presence={m.presence} />{m.fullName} {m.isTeamLeader && <Badge tone="info">{t('leader')}</Badge>}</span> },
        { head: t('status'), cell: (m: any) => label('activity', m.activity) }, { head: t('openChats'), cell: (m: any) => fmt.num(m.openChats) },
        { head: t('lastReply'), cell: (m: any) => m.lastReplyAt ? fmt.dateTime(m.lastReplyAt) : '—' },
        { head: t('avgResponse'), cell: (m: any) => m.avgFirstResponseSeconds == null ? '—' : <Badge tone={m.isSlow ? 'danger' : 'ok'}>{fmt.num(m.avgFirstResponseSeconds)}s · {m.isSlow ? t('slow') : t('fast')}</Badge> },
      ]} /></Card>
    </div>
  );
}
