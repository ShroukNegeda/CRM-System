import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Card, Empty, PageHeader } from '../components/ui';
import { get } from '../lib/api';
import { useT } from '../lib/i18n';

export default function Audit() {
  const { t, fmt } = useT(); const [action, setAction] = useState('');
  const q = useQuery({ queryKey: ['audit', action], queryFn: () => get('/audit', { action, limit: 100 }) });
  return (
    <div>
      <PageHeader title={t('nav.audit')} subtitle={t('auditSub')} />
      <div className="input-icon" style={{ maxWidth: 360, marginBottom: 14 }}><Icon name="search" size={16} /><input placeholder={t('filterAction')} value={action} onChange={(e) => setAction(e.target.value)} dir="ltr" /></div>
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} empty={<Empty icon="clipboard" />} cols={[
        { head: t('date'), cell: (a: any) => fmt.dateTime(a.at) }, { head: t('action'), cell: (a: any) => <code>{a.action}</code> }, { head: t('entity'), cell: (a: any) => <span className="muted small">{a.entityType ?? ''} {a.entityId ?? ''}</span> },
        { head: t('actor'), cell: (a: any) => a.actorId ? <span className="small">{a.actorId}</span> : t('system') }, { head: t('details'), cell: (a: any) => <code style={{ fontSize: 11 }}>{JSON.stringify(a.after ?? a.before ?? '').slice(0, 110)}</code> },
      ]} /></Card>
    </div>
  );
}
