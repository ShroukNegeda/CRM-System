import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Icon, Logo } from '../components/Icon';
import { LangButton, ThemeMenu } from '../components/ThemeMenu';
import { Button, Field } from '../components/ui';
import { post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useT } from '../lib/i18n';

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { t } = useT();
  return (
    <div className="auth">
      <section className="auth-hero" aria-hidden="false">
        <div className="row"><Logo size={46} /><div><div style={{ fontWeight: 700, fontSize: 20 }}>{t('appName')}</div><div style={{ color: '#b8cdf5', fontSize: 12.5 }}>{t('tagline')}</div></div></div>
        <div>
          <h1>{t('heroTitle')}</h1><p>{t('heroBody')}</p>
          <ul>{(['feat1', 'feat2', 'feat3'] as const).map((k, i) => <li key={k}><span className="i"><Icon name={(['users', 'lock', 'shield'] as const)[i]} /></span>{t(k)}</li>)}</ul>
        </div>
        <div style={{ color: '#9fb8ea', fontSize: 12 }}>© Afandy - Travel</div>
      </section>
      <section className="auth-form">
        <div className="tools"><ThemeMenu /><LangButton /></div>
        <div className="auth-card"><h2>{title}</h2>{subtitle && <p className="sub">{subtitle}</p>}{children}</div>
      </section>
    </div>
  );
}
export function Login() {
  const { me, login } = useAuth(); const { t, errText } = useT(); const nav = useNavigate(); const loc = useLocation();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  if (me) return <Navigate to={(loc.state as { from?: string } | null)?.from ?? '/'} replace />;
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await login(email, password); nav('/', { replace: true }); } catch (x) { setErr(errText(x)); } finally { setBusy(false); } };
  return (
    <Shell title={t('welcomeBack')} subtitle={t('loginSubtitle')}>
      <form onSubmit={submit}>
        <Field label={t('email')}><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" /></Field>
        <Field label={t('password')}><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" /></Field>
        {err && <p className="err" role="alert">{err}</p>}
        <Button variant="primary" block disabled={busy} type="submit">{t('login')}</Button>
        <p style={{ marginTop: 18 }}><Link to="/forgot-password">{t('forgot')}</Link></p>
      </form>
    </Shell>
  );
}
export function ForgotPassword() {
  const { t } = useT(); const [email, setEmail] = useState(''); const [sent, setSent] = useState(false);
  return (
    <Shell title={t('forgotTitle')} subtitle={t('forgotHelp')}>
      {sent ? <div className="alert info"><Icon name="ok" />{t('linkSent')}</div> : (
        <form onSubmit={async (e) => { e.preventDefault(); await post('/auth/forgot-password', { email }).catch(() => {}); setSent(true); }}>
          <Field label={t('email')}><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} dir="ltr" /></Field>
          <Button variant="primary" block type="submit">{t('sendLink')}</Button>
        </form>)}
      <p style={{ marginTop: 18 }}><Link to="/login">{t('backToLogin')}</Link></p>
    </Shell>
  );
}
function PasswordForm({ title, endpoint }: { title: string; endpoint: string }) {
  const { t, errText } = useT(); const [sp] = useSearchParams(); const nav = useNavigate(); const [password, setPassword] = useState(''); const [err, setErr] = useState('');
  const token = sp.get('token') ?? '';
  return (
    <Shell title={title}>
      <form onSubmit={async (e) => { e.preventDefault(); try { await post(endpoint, { token, password }); nav('/login'); } catch (x) { setErr(errText(x)); } }}>
        <Field label={t('newPassword')} hint={t('passwordHint')}><input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" /></Field>
        {err && <p className="err" role="alert">{err}</p>}
        <Button variant="primary" block disabled={!token} type="submit">{t('save')}</Button>
      </form>
    </Shell>
  );
}
export const AcceptInvite = () => { const { t } = useT(); return <PasswordForm title={t('acceptInviteTitle')} endpoint="/auth/accept-invite" />; };
export const ResetPassword = () => { const { t } = useT(); return <PasswordForm title={t('resetTitle')} endpoint="/auth/reset-password" />; };
