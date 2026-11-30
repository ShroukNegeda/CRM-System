import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../lib/auth';
import { get, patch, post } from '../lib/api';
import { useT } from '../lib/i18n';
import { useRealtime } from '../lib/socket';
import { Icon, Logo, type IconName } from './Icon';
import { LangButton, ThemeMenu } from './ThemeMenu';
import { Avatar, Button, useMenu } from './ui';

export interface NavItem { to: string; key: string; icon: IconName; perm?: string[]; group: string }
export const NAV: NavItem[] = [
  { to: '/', key: 'nav.dashboard', icon: 'home', group: 'group.main' },
  { to: '/inbox', key: 'nav.inbox', icon: 'chat', perm: ['conversation.read.own', 'conversation.read.team', 'conversation.read.all'], group: 'group.sales' },
  { to: '/leads', key: 'nav.leads', icon: 'target', perm: ['lead.read.own', 'lead.read.team', 'lead.read.all'], group: 'group.sales' },
  { to: '/customers', key: 'nav.customers', icon: 'users', perm: ['customer.read.own', 'customer.read.team', 'customer.read.all'], group: 'group.sales' },
  { to: '/files', key: 'nav.files', icon: 'file', perm: ['file.read.own', 'file.read.team', 'file.read.all', 'file.read.ops'], group: 'group.sales' },
  { to: '/tasks', key: 'nav.tasks', icon: 'check', perm: ['task.manage'], group: 'group.sales' },
  { to: '/presence', key: 'nav.presence', icon: 'activity', perm: ['presence.read.team', 'presence.read.all'], group: 'group.sales' },
  { to: '/payments', key: 'nav.payments', icon: 'wallet', perm: ['payment.confirm', 'payment.read', 'payment.request.send', 'treasury.accounts.view', 'treasury.accounts.create', 'treasury.accounts.manage', 'treasury.requests.view', 'treasury.requests.review', 'treasury.receipts.create', 'treasury.transactions.view', 'treasury.reports.view'], group: 'group.operations' },
  { to: '/operations', key: 'nav.operations', icon: 'briefcase', perm: ['operations.manage'], group: 'group.operations' },
  { to: '/translation', key: 'nav.translation', icon: 'languages', perm: ['translation.manage'], group: 'group.operations' },
  { to: '/finance', key: 'nav.finance', icon: 'chart', perm: ['finance.read', 'finance.manage'], group: 'group.operations' },
  { to: '/ads', key: 'nav.ads', icon: 'megaphone', perm: ['ads.manage'], group: 'group.operations' },
  { to: '/reports', key: 'nav.reports', icon: 'chart', perm: ['report.read.team', 'report.read.all'], group: 'group.operations' },
  { to: '/users', key: 'nav.users', icon: 'user', perm: ['user.read.team', 'user.read.all'], group: 'group.admin' },
  { to: '/teams', key: 'nav.teams', icon: 'users', perm: ['team.read.team', 'team.read.all'], group: 'group.admin' },
  { to: '/departments', key: 'nav.departments', icon: 'building', perm: ['department.manage', 'team.read.all'], group: 'group.admin' },
  { to: '/roles', key: 'nav.roles', icon: 'shield', perm: ['role.manage'], group: 'group.admin' },
  { to: '/channels', key: 'nav.channels', icon: 'plug', perm: ['channel.manage'], group: 'group.admin' },
  { to: '/settings', key: 'nav.settings', icon: 'sliders', perm: ['settings.manage'], group: 'group.admin' },
  { to: '/audit', key: 'nav.audit', icon: 'clipboard', perm: ['audit.read'], group: 'group.admin' },
];
/** Menu entries are filtered by permission; the backend still enforces everything. */
export function useNav() { const { can } = useAuth(); return NAV.filter((i) => !i.perm || can(...i.perm)); }

export function Layout() {
  const { me, logout } = useAuth(); const { t, fmt } = useT(); const nav = useNav(); const qc = useQueryClient(); const loc = useLocation();
  const [open, setOpen] = useState(false); const bell = useMenu(); const user = useMenu();
  useRealtime(!!me && import.meta.env.VITE_ENABLE_REALTIME !== 'false');
  const notes = useQuery({ queryKey: ['notifications'], queryFn: () => get('/notifications', { limit: 15 }), enabled: !!me, refetchInterval: 60_000 });
  const unread = (notes.data?.meta?.unreadCount as number) ?? 0;
  const setPresence = async (status: 'ONLINE' | 'BUSY') => { await patch('/presence', { status }); qc.invalidateQueries({ queryKey: ['presence'] }); };
  const current = NAV.find((n) => (n.to === '/' ? loc.pathname === '/' : loc.pathname.startsWith(n.to)));
  let lastGroup = '';
  return (
    <div className="app">
      <div className={`overlay ${open ? 'show' : ''}`} onClick={() => setOpen(false)} />
      <aside className={`sidebar ${open ? 'open' : ''}`} aria-label={t('menu')}>
        <div className="brand"><Logo size={40} /><div><div className="name">{t('appName')}</div><div className="sub">{t('tagline')}</div></div></div>
        <nav className="nav" onClick={() => setOpen(false)}>
          {nav.map((i) => { const g = i.group !== lastGroup ? ((lastGroup = i.group), i.group) : null; return (
            <div key={i.to}>{g && <div className="group">{t(g)}</div>}<NavLink to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}><Icon name={i.icon} />{t(i.key)}</NavLink></div>); })}
        </nav>
        <div className="side-foot">© Afandy - Travel</div>
      </aside>
      <div className="main">
        <header className="topbar">
          <Button small icon variant="ghost" className="menu-btn" onClick={() => setOpen(true)} aria-label={t('menu')}><Icon name="menu" /></Button>
          <div className="crumb">{current ? t(current.key) : ''}</div>
          <div className="spacer" />
          <select className="auto hide-sm" aria-label={t('status')} value={me?.presence === 'BUSY' ? 'BUSY' : 'ONLINE'} onChange={(e) => setPresence(e.target.value as 'ONLINE' | 'BUSY')} style={{ width: 'auto' }}>
            <option value="ONLINE">● {t('presence.ONLINE')}</option><option value="BUSY">● {t('presence.BUSY')}</option>
          </select>
          <ThemeMenu /><LangButton />
          <div className="menu-wrap" ref={bell.ref}>
            <Button small icon variant="ghost" aria-label={t('notifications')} aria-expanded={bell.open} onClick={() => bell.setOpen(!bell.open)}>
              <Icon name="bell" />{unread > 0 && <span className="unread" style={{ marginInlineStart: 4 }}>{unread}</span>}
            </Button>
            {bell.open && <div className="menu" style={{ width: 340 }}>
              <div className="row between" style={{ padding: '6px 12px' }}><strong>{t('notifications')}</strong><Button small variant="ghost" onClick={async () => { await post('/notifications/read-all'); qc.invalidateQueries({ queryKey: ['notifications'] }); }}>{t('markAllRead')}</Button></div>
              {(notes.data?.data ?? []).length === 0 && <div className="empty" style={{ padding: 24 }}>{t('noNotifications')}</div>}
              {(notes.data?.data ?? []).map((n: any) => <div key={n.id} className={`notif ${n.isRead ? '' : 'unread'}`}><Icon name="bell" /><div><div className="t">{n.title}</div>{n.body && <div className="muted small">{n.body}</div>}<div className="muted small">{fmt.dateTime(n.createdAt)}</div></div></div>)}
            </div>}
          </div>
          <div className="menu-wrap" ref={user.ref}>
            <button className="btn ghost" style={{ padding: '4px 8px' }} onClick={() => user.setOpen(!user.open)} aria-expanded={user.open}>
              <Avatar name={me?.fullName} presence={me?.presence} /><span className="hide-sm" style={{ textAlign: 'start' }}><div style={{ fontWeight: 700, lineHeight: 1.1 }}>{me?.fullName}</div><div className="muted small">{t(`role.${me?.role.name}`, me?.role.name)}</div></span>
            </button>
            {user.open && <div className="menu" onClick={() => user.setOpen(false)}>
              <div className="hd">{me?.email}</div>
              <Link className="item" to="/profile"><Icon name="user" />{t('nav.profile')}</Link><div className="sep" />
              <button onClick={logout}><Icon name="logout" />{t('logout')}</button>
            </div>}
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}
