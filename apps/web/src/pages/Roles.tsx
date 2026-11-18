import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Icon } from '../components/Icon';
import { Badge, Button, Card, Empty, Field, PageHeader, Skeleton, useConfirm, useToast } from '../components/ui';
import { del, get, post, put } from '../lib/api';
import { useLabel, useT } from '../lib/i18n';

/** Role/permission matrix editor. Permission keys come from the server catalog (single source of truth). */
export default function Roles() {
  const { t, errText } = useT(); const label = useLabel(); const qc = useQueryClient(); const toast = useToast(); const confirm = useConfirm();
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => get('/rbac/roles') }); const perms = useQuery({ queryKey: ['perm-catalog'], queryFn: () => get('/rbac/permissions') });
  const [sel, setSel] = useState<string | null>(null); const [draft, setDraft] = useState<string[] | null>(null); const [name, setName] = useState('');
  const role = (roles.data?.data ?? []).find((r: any) => r.id === sel);
  const groups = useMemo(() => (perms.data?.data ?? []).reduce((a: Record<string, any[]>, p: any) => { (a[p.key.split('.')[0]] ??= []).push(p); return a; }, {}), [perms.data]);
  const pick = (r: any) => { setSel(r.id); setDraft(r.permissions); };
  const refresh = () => qc.invalidateQueries({ queryKey: ['roles'] });
  const dirty = !!role && !!draft && JSON.stringify([...draft].sort()) !== JSON.stringify([...role.permissions].sort());
  if (roles.isLoading || perms.isLoading) return <Card><Skeleton rows={6} /></Card>;
  return (
    <div>
      <PageHeader title={t('nav.roles')} subtitle={t('rolesSub')} />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(240px, 300px) 1fr', alignItems: 'start' }}>
        <Card>
          <div className="stack" style={{ gap: 6 }}>{(roles.data?.data ?? []).map((r: any) => <button key={r.id} className={`btn ${sel === r.id ? 'primary' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => pick(r)}><span>{label('role', r.name)}</span><Badge>{r.userCount}</Badge></button>)}</div>
          <hr />
          <Field label={t('newPosition')}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button block disabled={name.length < 2} onClick={async () => { try { const r = await post('/rbac/roles', { name, cloneFromRoleId: sel ?? undefined, permissions: [] }); setName(''); await refresh(); pick(r.data); } catch (e) { toast(errText(e), true); } }}><Icon name="plus" size={16} />{sel ? t('cloneSelected') : t('create')}</Button>
        </Card>
        <Card>
          {!role || !draft ? <Empty icon="shield" text={t('selectRole')} /> : (<>
            <div className="row between"><div><h3 style={{ margin: 0 }}>{label('role', role.name)}</h3><span className="muted small">{role.isSystem ? t('systemRole') : ''} {role.userCount} {t('usersWithRole')}</span></div>
              <div className="row"><Button variant="primary" disabled={!dirty} onClick={async () => { try { await put(`/rbac/roles/${role.id}`, { permissions: draft }); toast(t('saved')); refresh(); } catch (e) { toast(errText(e), true); } }}>{t('save')}</Button>
                {!role.isSystem && <Button variant="danger" onClick={async () => { if (!(await confirm(`${t('delete')}?`, true))) return; try { await del(`/rbac/roles/${role.id}`); setSel(null); refresh(); } catch (e) { toast(errText(e), true); } }}>{t('delete')}</Button>}</div></div>
            {Object.entries(groups).map(([g, list]) => <div key={g} style={{ marginTop: 18 }}><div className="bold" style={{ marginBottom: 6 }}>{t(`pg.${g}`, g)}</div>
              <div className="grid cols-2" style={{ gap: 4 }}>{(list as any[]).map((p) => <label key={p.key} className="check" style={{ marginBottom: 2 }} title={p.description}><input type="checkbox" checked={draft.includes(p.key)} onChange={(e) => setDraft(e.target.checked ? [...draft, p.key] : draft.filter((k) => k !== p.key))} /><code>{p.key}</code></label>)}</div></div>)}
          </>)}
        </Card>
      </div>
    </div>
  );
}
