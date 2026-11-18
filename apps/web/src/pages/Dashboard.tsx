import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Avatar, Card, PageHeader, Skeleton, Stat } from '../components/ui';
import { get } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

export default function Dashboard() {
  const { me, can } = useAuth(); const { t, fmt } = useT(); const label = useLabel();
  const convs = useQuery({ queryKey: ['conversations', 'dash'], queryFn: () => get('/conversations', { limit: 100, unread: true }), enabled: can('conversation.read.own', 'conversation.read.team', 'conversation.read.all') });
  const leads = useQuery({ queryKey: ['leads', 'dash'], queryFn: () => get('/leads', { limit: 100, status: 'NEW' }), enabled: can('lead.read.own', 'lead.read.team', 'lead.read.all') });
  const files = useQuery({ queryKey: ['files', 'dash'], queryFn: () => get('/files', { limit: 100 }), enabled: can('file.read.own', 'file.read.team', 'file.read.all', 'file.read.ops') });
  const tasks = useQuery({ queryKey: ['tasks', 'dash'], queryFn: () => get('/tasks', { overdue: true }), enabled: can('task.manage') });
  const board = useQuery({ queryKey: ['presence'], queryFn: () => get('/presence/team'), enabled: can('presence.read.team', 'presence.read.all') });
  const users = useQuery({ queryKey: ['users', 'dash'], queryFn: () => get('/users', { limit: 100, status: 'ACTIVE' }), enabled: can('user.read.all') });
  const teams = useQuery({ queryKey: ['teams'], queryFn: () => get('/teams'), enabled: can('team.read.all') });
  const chans = useQuery({ queryKey: ['channels'], queryFn: () => get('/channels'), enabled: can('channel.manage') });
  const n = (q: { data?: { data?: unknown[]; meta?: { nextCursor?: string | null } } }) => `${fmt.num(q.data?.data?.length ?? 0)}${q.data?.meta?.nextCursor ? '+' : ''}`;
  const byClass = ['FULLY_PAID', 'PARTIALLY_PAID', 'PAY_AFTER_APPROVAL'].map((c) => ({ c, count: (files.data?.data ?? []).filter((f: any) => f.classification === c).length }));
  const max = Math.max(1, ...byClass.map((b) => b.count)); const colors: Record<string, string> = { FULLY_PAID: 'var(--ok)', PARTIALLY_PAID: 'var(--accent)', PAY_AFTER_APPROVAL: 'var(--primary)' };
  return (
    <div>
      <PageHeader title={`${t('greeting')} ${me?.fullName.split(' ')[0] ?? ''} 👋`} subtitle={t('dashSubtitle')} />
      <div className="grid cols-4" style={{ marginBottom: 20 }}>
        {convs.data && <Stat icon="chat" label={t('unreadChats')} value={n(convs)} to="/inbox" />}
        {leads.data && <Stat icon="target" label={t('newLeads')} value={n(leads)} tone="ok" to="/leads" />}
        {files.data && <Stat icon="file" label={t('activeFiles')} value={n(files)} to="/files" />}
        {tasks.data && <Stat icon="check" label={t('overdueTasks')} value={n(tasks)} tone={tasks.data.data.length ? 'danger' : 'ok'} to="/tasks" />}
        {users.data && <Stat icon="user" label={t('staffCount')} value={n(users)} to="/users" />}
        {teams.data && <Stat icon="users" label={t('teamsCount')} value={fmt.num(teams.data.data.length)} to="/teams" />}
        {chans.data && <Stat icon="plug" label={t('channelsCount')} value={fmt.num(chans.data.data.filter((c: any) => c.status === 'ACTIVE').length)} to="/channels" />}
      </div>
      <div className="grid cols-2">
        {files.data && <Card title={t('filesByPayment')}><div className="progress">{byClass.map((b) => <div className="r" key={b.c}><span>{label('cls', b.c)}</span><div className="bar"><span style={{ width: `${(b.count / max) * 100}%`, background: colors[b.c] }} /></div><strong>{fmt.num(b.count)}</strong></div>)}</div></Card>}
        {can('presence.read.team', 'presence.read.all') && (
          <Card title={t('teamActivity')} actions={<Link to="/presence">{t('details')}</Link>}>
            {board.isLoading ? <Skeleton rows={3} /> : <div className="stack">{(board.data?.data ?? []).slice(0, 6).map((m: any) => <div key={m.id} className="row between"><span className="row"><Avatar name={m.fullName} presence={m.presence} size="sm" />{m.fullName}</span><span className="muted small">{label('activity', m.activity)} · {fmt.num(m.openChats)} {t('chats')}</span></div>)}</div>}
          </Card>)}
      </div>
    </div>
  );
}
