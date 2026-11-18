import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Avatar, Badge, Button, Card, Empty, Field, Modal, PageHeader, Status, useToast } from '../components/ui';
import { get, patch, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

export default function Teams() {
  const { t, errText, fmt } = useT(); const label = useLabel(); const { can, me } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['teams'], queryFn: () => get('/teams') }); const deps = useQuery({ queryKey: ['departments'], queryFn: () => get('/departments') });
  const [open, setOpen] = useState(false); const [detail, setDetail] = useState<any>(null); const [name, setName] = useState(''); const [dep, setDep] = useState(me?.department.id ?? '');
  const refresh = () => qc.invalidateQueries({ queryKey: ['teams'] });
  return (
    <div>
      <PageHeader title={t('nav.teams')} subtitle={t('teamsSub')} actions={can('team.create.all', 'team.create.department') && <Button variant="primary" onClick={() => setOpen(true)}><Icon name="plus" size={16} />{t('create')}</Button>} />
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} onRow={(x: any) => setDetail(x)} empty={<Empty icon="users" />} cols={[
        { head: t('team'), cell: (x: any) => <strong>{x.name}</strong> }, { head: t('department'), cell: (x: any) => label('dept', x.department.type) },
        { head: t('leader'), cell: (x: any) => x.leader ? <span className="row"><Avatar name={x.leader.fullName} size="sm" />{x.leader.fullName}</span> : '—' },
        { head: t('members'), cell: (x: any) => fmt.num(x._count.members) }, { head: t('nav.channels'), cell: (x: any) => fmt.num(x._count.channelAccounts) },
        { head: t('status'), cell: (x: any) => <Badge tone={x.isActive ? 'ok' : 'danger'}>{x.isActive ? t('active') : t('inactive')}</Badge> },
      ]} /></Card>
      {open && <Modal title={t('nav.teams')} onClose={() => setOpen(false)}>
        <Field label={t('name')}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {can('team.create.all') && <Field label={t('department')}><select value={dep} onChange={(e) => setDep(e.target.value)}><option value="">{t('selectPlaceholder')}</option>{(deps.data?.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{label('dept', d.type)}</option>)}</select></Field>}
        <div className="row end"><Button onClick={() => setOpen(false)}>{t('cancel')}</Button><Button variant="primary" disabled={name.length < 2} onClick={async () => { try { await post('/teams', { name, departmentId: dep || undefined }); setOpen(false); setName(''); refresh(); } catch (e) { toast(errText(e), true); } }}>{t('create')}</Button></div></Modal>}
      {detail && <TeamDetail id={detail.id} onClose={() => { setDetail(null); refresh(); }} />}
    </div>
  );
}
function TeamDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, errText } = useT(); const label = useLabel(); const { can } = useAuth(); const toast = useToast(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['team', id], queryFn: () => get(`/teams/${id}`) }); const tm = q.data?.data;
  const free = useQuery({ queryKey: ['free-users', tm?.department.id], queryFn: () => get('/users', { departmentId: tm.department.id, limit: 100 }), enabled: !!tm });
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); qc.invalidateQueries({ queryKey: ['team', id] }); qc.invalidateQueries({ queryKey: ['free-users'] }); } catch (e) { toast(errText(e), true); } };
  if (!tm) return null;
  const addable = (free.data?.data ?? []).filter((u: any) => !u.teamId && u.status !== 'DISABLED');
  const canEdit = can('team.update.all', 'team.update.team');
  return (
    <Modal wide title={tm.name} onClose={onClose}>
      <div className="row" style={{ marginBottom: 14 }}>
        <Field label={t('strategy')}><select disabled={!canEdit} value={tm.strategy} onChange={(e) => act(() => patch(`/teams/${id}`, { strategy: e.target.value }))}>{['ROUND_ROBIN', 'LEAST_LOADED', 'MANUAL'].map((s) => <option key={s} value={s}>{label('strategy', s)}</option>)}</select></Field>
        <Field label={t('maxOpenChats')}><input type="number" min="1" disabled={!canEdit} defaultValue={tm.maxOpenChats} onBlur={(e) => Number(e.target.value) !== tm.maxOpenChats && act(() => patch(`/teams/${id}`, { maxOpenChats: Number(e.target.value) }))} dir="ltr" /></Field>
        {can('team.update.all') && <div className="field"><Button onClick={() => act(() => patch(`/teams/${id}`, { isActive: !tm.isActive }))}>{tm.isActive ? t('deactivate') : t('activate')}</Button></div>}
      </div>
      <DataTable rows={tm.members} empty={<Empty icon="user" />} cols={[
        { head: t('name'), cell: (u: any) => <span className="row"><Avatar name={u.fullName} presence={u.presence} size="sm" />{u.fullName} {u.isTeamLeader && <Badge tone="info">{t('leader')}</Badge>}</span> }, { head: t('role'), cell: (u: any) => label('role', u.role.name) }, { head: t('status'), cell: (u: any) => <Status kind="us" value={u.status} /> },
        { head: '', cell: (u: any) => <div className="row">
          {can('team.leader.assign') && !u.isTeamLeader && <Button small onClick={() => act(() => post(`/teams/${id}/leader`, { userId: u.id }))}>{t('makeLeader')}</Button>}
          {can('user.move.all', 'user.move.team') && !u.isTeamLeader && <Button small variant="danger" onClick={() => act(() => post(`/users/${u.id}/move`, { teamId: null }))}>{t('remove')}</Button>}</div> },
      ]} />
      {can('user.move.all', 'user.move.team') && addable.length > 0 && <div style={{ marginTop: 14 }}><Field label={t('addMember')}><select value="" onChange={(e) => e.target.value && act(() => post(`/teams/${id}/members`, { userId: e.target.value }))}><option value="">{t('selectPlaceholder')}</option>{addable.map((u: any) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</select></Field></div>}
    </Modal>
  );
}
