import { lazy, Suspense, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Icon } from './components/Icon';
import { Layout } from './components/Layout';
import { Card, Empty, PageHeader, Spinner } from './components/ui';
import { useAuth } from './lib/auth';
import { useT } from './lib/i18n';
import { AcceptInvite, ForgotPassword, Login, ResetPassword } from './pages/AuthPages';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Inbox = lazy(() => import('./pages/Inbox'));
const Leads = lazy(() => import('./pages/Leads'));
const Customers = lazy(() => import('./pages/Customers'));
const CustomerDetail = lazy(() => import('./pages/CustomerDetail'));
const Files = lazy(() => import('./pages/Files'));
const Tasks = lazy(() => import('./pages/Tasks'));
const Presence = lazy(() => import('./pages/Presence'));
const Users = lazy(() => import('./pages/Users'));
const Teams = lazy(() => import('./pages/Teams'));
const Departments = lazy(() => import('./pages/Departments'));
const Roles = lazy(() => import('./pages/Roles'));
const Channels = lazy(() => import('./pages/Channels'));
const Settings = lazy(() => import('./pages/Settings'));
const Audit = lazy(() => import('./pages/Audit'));
const Profile = lazy(() => import('./pages/Profile'));
const Payments = lazy(() => import('./pages/Payments'));

export function Forbidden() { const { t } = useT(); return <Card><div className="empty"><Icon name="lock" size={40} /><h2>403</h2><p>{t('forbidden')}</p></div></Card>; }
function NotFoundPage() { const { t } = useT(); return <div className="auth-form" style={{ minHeight: '100vh' }}><div className="auth-card empty"><h1>404</h1><p>{t('notFound')}</p><Link to="/">{t('nav.dashboard')}</Link></div></div>; }
function Soon({ title }: { title: string }) { const { t } = useT(); return <div><PageHeader title={title} /><Card><Empty icon="plane" text={`${t('comingSoonTitle')} — ${t('comingSoon')}`} /></Card></div>; }

/** Redirects anonymous users to login; shows 403 when the user lacks every listed permission. */
export function Protected({ perm, children }: { perm?: string[]; children: ReactNode }) {
  const { me, loading, can } = useAuth(); const loc = useLocation();
  if (loading) return <Spinner />;
  if (!me) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  if (perm && !can(...perm)) return <Forbidden />;
  return <>{children}</>;
}
const P = (perm: string[] | undefined, el: ReactNode) => <Protected perm={perm}>{el}</Protected>;

export function App() {
  const { t } = useT();
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={<Login />} /><Route path="/accept-invite" element={<AcceptInvite />} />
        <Route path="/forgot-password" element={<ForgotPassword />} /><Route path="/reset-password" element={<ResetPassword />} />
        <Route element={<Protected><Layout /></Protected>}>
          <Route index element={<Dashboard />} />
          <Route path="profile" element={<Profile />} />
          <Route path="inbox" element={P(['conversation.read.own', 'conversation.read.team', 'conversation.read.all'], <Inbox />)} />
          <Route path="leads" element={P(['lead.read.own', 'lead.read.team', 'lead.read.all'], <Leads />)} />
          <Route path="customers" element={P(['customer.read.own', 'customer.read.team', 'customer.read.all'], <Customers />)} />
          <Route path="customers/:id" element={P(['customer.read.own', 'customer.read.team', 'customer.read.all'], <CustomerDetail />)} />
          <Route path="files/:id?" element={P(['file.read.own', 'file.read.team', 'file.read.all', 'file.read.ops'], <Files />)} />
          <Route path="tasks" element={P(['task.manage'], <Tasks />)} />
          <Route path="presence" element={P(['presence.read.team', 'presence.read.all'], <Presence />)} />
          <Route path="users" element={P(['user.read.team', 'user.read.all'], <Users />)} />
          <Route path="teams" element={P(['team.read.team', 'team.read.all'], <Teams />)} />
          <Route path="departments" element={P(['department.manage', 'team.read.all'], <Departments />)} />
          <Route path="roles" element={P(['role.manage'], <Roles />)} />
          <Route path="channels" element={P(['channel.manage'], <Channels />)} />
          <Route path="settings" element={P(['settings.manage'], <Settings />)} />
          <Route path="audit" element={P(['audit.read'], <Audit />)} />
          {/* modules delivered in later phases keep their place in the navigation */}
          <Route path="payments" element={P(['payment.confirm', 'payment.read', 'payment.request.send', 'treasury.accounts.view', 'treasury.accounts.create', 'treasury.accounts.manage', 'treasury.requests.view', 'treasury.requests.review', 'treasury.receipts.create', 'treasury.transactions.view', 'treasury.reports.view'], <Payments />)} />
          <Route path="operations" element={P(['operations.manage'], <Soon title={t('nav.operations')} />)} />
          <Route path="translation" element={P(['translation.manage'], <Soon title={t('nav.translation')} />)} />
          <Route path="finance" element={P(['finance.read', 'finance.manage'], <Soon title={t('nav.finance')} />)} />
          <Route path="ads" element={P(['ads.manage'], <Soon title={t('nav.ads')} />)} />
          <Route path="reports" element={P(['report.read.team', 'report.read.all'], <Soon title={t('nav.reports')} />)} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
