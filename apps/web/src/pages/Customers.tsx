import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Avatar, Button, Card, Empty, MaskedPhone, PageHeader, useToast } from '../components/ui';
import { get, getAccessToken } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useT } from '../lib/i18n';

export default function Customers() {
  const { t, fmt, errText } = useT(); const { can } = useAuth(); const nav = useNavigate(); const toast = useToast(); const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['customers', search], queryFn: () => get('/customers', { search, limit: 100 }) });
  const exportCsv = async () => {
    try {
      const r = await fetch('/api/customers/export.csv', { headers: { Authorization: `Bearer ${getAccessToken()}` }, credentials: 'include' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error?.message ?? 'Export failed');
      const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = 'customers.csv'; a.click(); URL.revokeObjectURL(url);
    } catch (e) { toast(errText(e), true); }
  };
  return (
    <div>
      <PageHeader title={t('nav.customers')} subtitle={t('customersSub')} actions={can('customer.export') && <Button onClick={exportCsv} title={t('exportHint')}><Icon name="download" size={16} />{t('exportCsv')}</Button>} />
      <div className="input-icon" style={{ maxWidth: 340, marginBottom: 14 }}><Icon name="search" size={16} /><input placeholder={t('search')} value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} onRow={(c: any) => nav(`/customers/${c.id}`)} empty={<Empty icon="users" />} cols={[
        { head: t('name'), sort: (c: any) => c.fullName, cell: (c: any) => <span className="row"><Avatar name={c.fullName} size="sm" /><strong>{c.fullName}</strong></span> }, { head: t('phone'), cell: (c: any) => <MaskedPhone value={c.phone} /> },
        { head: t('email'), cell: (c: any) => c.email ?? '—' }, { head: t('owner'), cell: (c: any) => c.owner?.fullName ?? '—' }, { head: t('created'), cell: (c: any) => fmt.date(c.createdAt) },
      ]} /></Card>
    </div>
  );
}
