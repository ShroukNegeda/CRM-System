import { useState } from 'react';
import { Avatar, Badge, Button, Card, Field, PageHeader, useToast } from '../components/ui';
import { post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

export default function Profile() {
  const { me, logout } = useAuth(); const { t, errText } = useT(); const label = useLabel(); const toast = useToast();
  const [cur, setCur] = useState(''); const [next, setNext] = useState('');
  if (!me) return null;
  return (
    <div>
      <PageHeader title={t('nav.profile')} />
      <div className="grid cols-2">
        <Card>
          <div className="row" style={{ marginBottom: 16 }}><Avatar name={me.fullName} presence={me.presence} size="lg" /><div><strong style={{ fontSize: 18 }}>{me.fullName}</strong><div className="muted ltr">{me.email}</div></div></div>
          <dl className="kv"><dt>{t('role')}</dt><dd>{label('role', me.role.name)}</dd><dt>{t('department')}</dt><dd>{label('dept', me.department.type)}</dd><dt>{t('team')}</dt><dd>{me.team?.name ?? '—'}</dd>
            <dt>{t('scopeLabel')}</dt><dd className="row" style={{ gap: 6 }}>{Object.entries(me.scopes).map(([k, v]) => <Badge key={k} tone={v === 'none' ? undefined : 'info'}>{k}: {v}</Badge>)}</dd></dl>
        </Card>
        <Card title={t('changePassword')}>
          <Field label={t('currentPassword')}><input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} dir="ltr" /></Field>
          <Field label={t('newPassword')} hint={t('passwordHint')}><input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} dir="ltr" /></Field>
          <div className="row"><Button variant="primary" disabled={!cur || next.length < 8} onClick={async () => { try { await post('/auth/change-password', { currentPassword: cur, newPassword: next }); toast(t('passwordChanged')); await logout(); } catch (e) { toast(errText(e), true); } }}>{t('save')}</Button>
            <Button variant="danger" onClick={async () => { await post('/auth/logout-all'); await logout(); }}>{t('signOutEverywhere')}</Button></div>
        </Card>
        <Card title={`${t('myAccess')} (${me.permissions.length})`}><div className="row" style={{ gap: 6 }}>{me.permissions.map((p) => <code key={p}>{p}</code>)}</div></Card>
      </div>
    </div>
  );
}
