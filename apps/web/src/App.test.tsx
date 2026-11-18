import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Protected } from './App';
import { previewContract } from './components/ContractForm';
import { ThemeMenu } from './components/ThemeMenu';
import { MaskedPhone, Status } from './components/ui';
import { ar, en } from './lib/dict';
import { I18nProvider, useT } from './lib/i18n';
import { ThemeProvider } from './lib/theme';
import * as authModule from './lib/auth';

const mockAuth = (permissions: string[] | null) => vi.spyOn(authModule, 'useAuth').mockReturnValue({
  me: permissions ? ({ id: '1', permissions } as any) : null, loading: false, login: async () => {}, logout: async () => {}, reload: async () => {},
  can: (...k: string[]) => !!permissions && k.some((x) => permissions.includes(x)),
});
const wrap = (el: React.ReactNode) => <ThemeProvider><I18nProvider>{el}</I18nProvider></ThemeProvider>;
const renderAt = (el: React.ReactNode) => render(wrap(<MemoryRouter initialEntries={['/secret']}><Routes><Route path="/login" element={<div>login page</div>} /><Route path="/secret" element={el} /></Routes></MemoryRouter>));
beforeEach(() => { localStorage.clear(); document.documentElement.dataset.theme = 'light'; });

describe('route guard', () => {
  it('redirects anonymous users to login', () => { mockAuth(null); renderAt(<Protected perm={['x']}><div>secret</div></Protected>); expect(screen.getByText('login page')).toBeInTheDocument(); });
  it('shows 403 when the permission is missing', () => { mockAuth(['other']); renderAt(<Protected perm={['x']}><div>secret</div></Protected>); expect(screen.getByText('403')).toBeInTheDocument(); expect(screen.queryByText('secret')).toBeNull(); });
  it('renders the page when allowed', () => { mockAuth(['x']); renderAt(<Protected perm={['x', 'y']}><div>secret</div></Protected>); expect(screen.getByText('secret')).toBeInTheDocument(); });
});
describe('MaskedPhone', () => {
  it('shows exactly what the server sent (never unmasks)', () => { render(<MaskedPhone value="010******78" />); expect(screen.getByText('010******78')).toBeInTheDocument(); });
  it('shows a dash for empty', () => { render(<MaskedPhone value={null} />); expect(screen.getByText('—')).toBeInTheDocument(); });
});
describe('contract preview (display only)', () => {
  const v = (o: object) => ({ serviceAmount: '10000', translationRequired: false, translationAmount: '', paidAmount: '0', ...o });
  it('three classifications', () => {
    expect(previewContract(v({ paidAmount: '10000' })).classification).toBe('FULLY_PAID');
    expect(previewContract(v({ paidAmount: '0' })).classification).toBe('PAY_AFTER_APPROVAL');
    expect(previewContract(v({ paidAmount: '4000' })).classification).toBe('PARTIALLY_PAID');
  });
  it('translation adds to total and is validated', () => {
    const p = previewContract(v({ translationRequired: true, translationAmount: '1000' })); expect(p.total).toBe(11000); expect(p.invalid).toBe(false);
    expect(previewContract(v({ translationRequired: true, translationAmount: '' })).invalid).toBe(true);
    expect(previewContract(v({ paidAmount: '20000' })).invalid).toBe(true);
  });
});

describe('theme: light / dark / system', () => {
  it('switches the document theme and remembers the choice', () => {
    render(wrap(<ThemeMenu />));
    fireEvent.click(screen.getByLabelText(/المظهر|Theme/));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /داكن|Dark/ }));
    expect(document.documentElement.dataset.theme).toBe('dark'); expect(localStorage.getItem('theme')).toBe('dark');
    fireEvent.click(screen.getByLabelText(/المظهر|Theme/)); fireEvent.click(screen.getByRole('menuitemradio', { name: /فاتح|Light/ }));
    expect(document.documentElement.dataset.theme).toBe('light'); expect(localStorage.getItem('theme')).toBe('light');
  });
});
describe('language: Arabic (RTL) / English (LTR)', () => {
  function Probe() { const { t, toggle, lang } = useT(); return <div><span data-testid="s">{t('nav.inbox')}</span><span data-testid="l">{lang}</span><button onClick={toggle}>x</button></div>; }
  it('defaults to Arabic/RTL and toggles to English/LTR, translating labels and enum badges', () => {
    render(wrap(<><Probe /><Status kind="fs" value="AWAITING_PAYMENT" /></>));
    expect(document.documentElement.dir).toBe('rtl'); expect(screen.getByTestId('s').textContent).toBe('المحادثات'); expect(screen.getByText('بانتظار الدفع')).toBeInTheDocument();
    fireEvent.click(screen.getByText('x'));
    expect(document.documentElement.dir).toBe('ltr'); expect(screen.getByTestId('s').textContent).toBe('Inbox'); expect(screen.getByText('Awaiting payment')).toBeInTheDocument();
    expect(localStorage.getItem('lang')).toBe('en');
  });
  it('Arabic provides every English key (and nothing is empty)', () => {
    const missing = Object.keys(en).filter((k) => !(k in ar) || !(ar as Record<string, string>)[k]);
    expect(missing).toEqual([]);
  });
  it('every literal t(\'key\') used in the source exists in the dictionary', () => {
    const files: string[] = []; const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f) && !/test|dict/.test(f)) files.push(p); } };
    walk(join(__dirname));
    const used = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([^'$]+)'/g)) used.add(m[1]);
    const unknown = [...used].filter((k) => !(k in en));
    expect(unknown).toEqual([]);
  });
});

describe('every server enum / role / setting / permission group has an Arabic + English label', () => {
  const api = join(__dirname, '../../api');
  const read = (p: string) => readFileSync(join(api, p), 'utf8');
  const enums: Record<string, string> = { FileStatus: 'fs', PaymentClassification: 'cls', Qualification: 'q', ConversationStatus: 'cs', LeadStatus: 'ls', Channel: 'ch', TaskStatus: 'ts', UserStatus: 'us', ChannelStatus: 'chs', LineItemType: 'li', Presence: 'presence', DepartmentType: 'dept', AssignmentStrategy: 'strategy' };
  it('schema enums', () => {
    const schema = read('prisma/schema.prisma'); const missing: string[] = [];
    for (const [name, prefix] of Object.entries(enums)) {
      const body = schema.match(new RegExp(`enum ${name} \\{([^}]*)\\}`))![1]; for (const v of body.split(/\s+/).filter(Boolean)) for (const d of [en, ar]) if (!((`${prefix}.${v}`) in d)) missing.push(`${prefix}.${v}`);
    }
    expect([...new Set(missing)]).toEqual([]);
  });
  it('roles, settings and permission groups', () => {
    const perms = read('src/modules/rbac/permissions.ts'); const settings = read('src/common/settings.ts'); const missing: string[] = [];
    for (const m of perms.matchAll(/^ {2}'([A-Z][^']+)': \{ description/gm)) if (!(`role.${m[1]}` in en)) missing.push(`role.${m[1]}`);
    for (const m of settings.matchAll(/^ {2}(\w+): \{ value/gm)) if (!(`set.${m[1]}` in en)) missing.push(`set.${m[1]}`);
    for (const m of perms.matchAll(/^ {2}'([a-z]+)\.[^']+': '/gm)) if (!(`pg.${m[1]}` in en)) missing.push(`pg.${m[1]}`);
    expect([...new Set(missing)]).toEqual([]);
  });
  it('server error codes the UI can receive', () => {
    const codes = ['UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND', 'VALIDATION_ERROR', 'RATE_LIMITED', 'CONFLICT', 'WINDOW_CLOSED', 'PAID_EXCEEDS_TOTAL', 'INVALID_AMOUNT', 'TRANSLATION_AMOUNT_REQUIRED', 'REASON_REQUIRED', 'INVALID_TRANSITION', 'UNASSIGNED_BUNDLES', 'INVALID_STATUS', 'CHANNEL_DISABLED', 'NO_CONVERSATION', 'NOTHING_DUE', 'BAD_REQUEST'];
    expect(codes.filter((c) => !(`err.${c}` in en))).toEqual([]);
  });
});
