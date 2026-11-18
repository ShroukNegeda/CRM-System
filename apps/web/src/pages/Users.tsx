import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { ReassignWizard } from '../components/ReassignWizard';
import { Avatar, Badge, Button, Card, Empty, Field, Modal, PageHeader, Skeleton, Status, Tabs, useConfirm, useToast } from '../components/ui';
import { del, get, post, put } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

export default function Users() {
  const { t, errText, fmt } = useT(); const label = useLabel(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast(); const confirm = useConfirm();
  const [f, setF] = useState({ departmentId: '', teamId: '', status: '', search: '' }); const [inv, setInv] = useState(false); const [wiz, setWiz] = useState<any>(null); const [perm, setPerm] = useState<any>(null);
  const q = useQuery({ queryKey: ['users', f], queryFn: () => get('/users', { ...f, limit: 100 }) });
  const deps = useQuery({ queryKey: ['departments'], queryFn: () => get('/departments') }); const teams = useQuery({ queryKey: ['teams'], queryFn: () => get('/teams') });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['users'] }); qc.invalidateQueries({ queryKey: ['invitations'] }); };
  const [tab, setTab] = useState<'users' | 'invites'>('users');
  const invites = useQuery({ queryKey: ['invitations'], queryFn: () => get('/invitations') });
  const disable = async (u: any) => {
    if (!(await confirm(t('disableConfirm'), true))) return;
    try { const r = await post(`/users/${u.id}/disable`); refresh(); if (r.data.pendingReassignment.total > 0) setWiz(u); else toast(t('saved')); } catch (e) { toast(errText(e), true); }
  };
  return (
    <div>
      <PageHeader title={t('nav.users')} subtitle={t('usersSub')} actions={can('user.create.all', 'user.create.team') && <Button variant="primary" onClick={() => setInv(true)}><Icon name="plus" size={16} />{t('invite')}</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[['users', t('usersTab')], ['invites', `${t('invitations')}${invites.data?.data?.length ? ` (${invites.data.data.length})` : ''}`]]} />
      {tab === 'invites' ? (
        <Card pad={false}><DataTable loading={invites.isLoading} rows={invites.data?.data} empty={<Empty icon="user" text={t('noInvitations')} />} cols={[
          { head: t('name'), cell: (x: any) => <strong>{x.fullName ?? '—'}</strong> }, { head: t('email'), cell: (x: any) => <span className="ltr">{x.email}</span> },
          { head: t('expires'), sort: (x: any) => x.expiresAt, cell: (x: any) => fmt.dateTime(x.expiresAt) },
          { head: '', cell: (x: any) => <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button small onClick={async () => { try { await post(`/invitations/${x.id}/resend`); toast(t('invitationResent')); } catch (e) { toast(errText(e), true); } }}>{t('resend')}</Button>
            <Button small variant="danger" onClick={async () => { if (await confirm(t('revoke') + '?', true)) { try { await del(`/invitations/${x.id}`); refresh(); } catch (e) { toast(errText(e), true); } } }}>{t('revoke')}</Button></div> },
        ]} /></Card>
      ) : (<>
      <div className="row" style={{ marginBottom: 14 }}>
        <div className="input-icon" style={{ width: 240 }}><Icon name="search" size={16} /><input placeholder={t('search')} value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} /></div>
        <select className="auto" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}><option value="">{t('department')}</option>{(deps.data?.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{label('dept', d.type)}</option>)}</select>
        <select className="auto" value={f.teamId} onChange={(e) => setF({ ...f, teamId: e.target.value })}><option value="">{t('team')}</option>{(teams.data?.data ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select className="auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">{t('status')}</option>{['ACTIVE', 'INVITED', 'DISABLED'].map((s) => <option key={s} value={s}>{label('us', s)}</option>)}</select>
      </div>
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} empty={<Empty icon="user" />} cols={[
        { head: t('name'), sort: (u: any) => u.fullName, cell: (u: any) => <span className="row"><Avatar name={u.fullName} presence={u.presence} />{u.fullName} {u.isTeamLeader && <Badge tone="info">{t('leader')}</Badge>}</span> }, { head: t('email'), sort: (u: any) => u.email, cell: (u: any) => <span className="ltr">{u.email}</span> },
        { head: t('role'), cell: (u: any) => label('role', u.role.name) }, { head: t('department'), cell: (u: any) => label('dept', u.department.type) }, { head: t('team'), cell: (u: any) => u.team?.name ?? '—' },
        { head: t('status'), cell: (u: any) => <Status kind="us" value={u.status} /> },
        { head: '', cell: (u: any) => <div className="row" style={{ gap: 6 }}>
          {can('permission.override') && <Button small icon variant="ghost" title={t('userPermissions')} onClick={() => setPerm(u)}><Icon name="shield" size={16} /></Button>}
          {can('file.reassign.team', 'file.reassign.all') && u.department.type === 'SALES' && <Button small onClick={() => setWiz(u)}><Icon name="swap" size={15} />{t('reassign')}</Button>}
          {u.status === 'DISABLED' ? can('user.disable.all', 'user.disable.team') && <Button small onClick={async () => { await post(`/users/${u.id}/enable`); refresh(); }}>{t('enable')}</Button> : can('user.disable.all', 'user.disable.team') && <Button small variant="danger" onClick={() => disable(u)}>{t('disable')}</Button>}</div> },
      ]} /></Card>
      </>)}
      {inv && <InviteModal onClose={() => { setInv(false); refresh(); }} />}
      {wiz && <ReassignWizard from={wiz} onClose={() => setWiz(null)} onDone={refresh} />}
      {perm && <PermissionsModal user={perm} onClose={() => setPerm(null)} />}
    </div>
  );
}

function InviteModal({ onClose }: { onClose: () => void }) {
  const { t, errText } = useT(); const label = useLabel(); const { can, me } = useAuth(); const toast = useToast();
  const roles = useQuery({ queryKey: ['roles-min'], queryFn: () => get('/rbac/roles') }); const deps = useQuery({ queryKey: ['departments'], queryFn: () => get('/departments') }); const teams = useQuery({ queryKey: ['teams'], queryFn: () => get('/teams') });
  const [v, setV] = useState({ email: '', fullName: '', roleId: '', departmentId: me?.department.id ?? '', teamId: me?.team?.id ?? '' }); const [link, setLink] = useState('');
  const admin = can('user.create.all');
  return (
    <Modal title={t('invite')} onClose={onClose}>
      <Field label={t('email')}><input type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} dir="ltr" /></Field>
      <Field label={t('name')}><input value={v.fullName} onChange={(e) => setV({ ...v, fullName: e.target.value })} /></Field>
      <Field label={t('role')}><select value={v.roleId} onChange={(e) => setV({ ...v, roleId: e.target.value })}><option value="">{t('selectPlaceholder')}</option>{(roles.data?.data ?? []).map((r: any) => <option key={r.id} value={r.id}>{label('role', r.name)}</option>)}</select></Field>
      {admin && <Field label={t('department')}><select value={v.departmentId} onChange={(e) => setV({ ...v, departmentId: e.target.value, teamId: '' })}><option value="">{t('selectPlaceholder')}</option>{(deps.data?.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{label('dept', d.type)}</option>)}</select></Field>}
      {admin && <Field label={t('team')}><select value={v.teamId} onChange={(e) => setV({ ...v, teamId: e.target.value })}><option value="">—</option>{(teams.data?.data ?? []).filter((x: any) => x.department.id === v.departmentId).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      {link && <div className="alert info" style={{ marginBottom: 12, wordBreak: 'break-all' }}><span className="ltr">{link}</span></div>}
      <div className="row end"><Button onClick={onClose}>{t('close')}</Button><Button variant="primary" disabled={!v.email || !v.fullName || !v.roleId} onClick={async () => { try { const r = await post('/users', { ...v, teamId: v.teamId || null, departmentId: v.departmentId || undefined }); toast(t('inviteSent')); if (r.data.inviteLink) setLink(r.data.inviteLink); else onClose(); } catch (e) { toast(errText(e), true); } }}>{t('send')}</Button></div>
    </Modal>
  );
}

/** Per-user exceptional permissions (ALLOW / DENY) + the resulting effective permission list. */
function PermissionsModal({ user, onClose }: { user: any; onClose: () => void }) {
  const { t, errText } = useT(); const toast = useToast(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['user-perms', user.id], queryFn: () => get(`/rbac/users/${user.id}/permissions`) }); const cat = useQuery({ queryKey: ['perm-catalog'], queryFn: () => get('/rbac/permissions') });
  const [key, setKey] = useState(''); const [effect, setEffect] = useState<'ALLOW' | 'DENY'>('ALLOW'); const [exp, setExp] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['user-perms', user.id] });
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); refresh(); } catch (e) { toast(errText(e), true); } };
  return (
    <Modal wide title={`${t('userPermissions')} — ${user.fullName}`} onClose={onClose}>
      {q.isLoading ? <Skeleton rows={4} /> : (<>
        <div className="row" style={{ marginBottom: 14, alignItems: 'flex-end' }}>
          <Field label={t('permissions')}><select value={key} onChange={(e) => setKey(e.target.value)}><option value="">{t('selectPlaceholder')}</option>{(cat.data?.data ?? []).map((p: any) => <option key={p.key} value={p.key}>{p.key}</option>)}</select></Field>
          <Field label={t('type')}><select value={effect} onChange={(e) => setEffect(e.target.value as 'ALLOW' | 'DENY')}><option value="ALLOW">{t('allowed')}</option><option value="DENY">{t('denied')}</option></select></Field>
          <Field label={`${t('due')} (${t('optional')})`}><input type="datetime-local" value={exp} onChange={(e) => setExp(e.target.value)} dir="ltr" /></Field>
          <div className="field"><Button variant="primary" disabled={!key} onClick={() => run(() => put(`/rbac/users/${user.id}/permissions/${key}`, { effect, ...(exp ? { expiresAt: new Date(exp).toISOString() } : {}) }))}>{t('add')}</Button></div>
        </div>
        {(q.data?.data.overrides ?? []).map((o: any) => <div key={o.id} className="row between" style={{ padding: '6px 0' }}><span><code>{o.key}</code> <Badge tone={o.effect === 'ALLOW' ? 'ok' : 'danger'}>{o.effect === 'ALLOW' ? t('allowed') : t('denied')}</Badge></span><Button small variant="danger" onClick={() => run(() => del(`/rbac/users/${user.id}/permissions/${o.key}`))}>{t('remove_override')}</Button></div>)}
        <hr /><strong>{t('effective')}</strong>
        <div className="row" style={{ marginTop: 8, gap: 6 }}>{(q.data?.data.effective ?? []).map((k: string) => <code key={k}>{k}</code>)}</div>
      </>)}
    </Modal>
  );
}
