import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DataTable } from '../components/DataTable';
import { Badge, Button, Card, PageHeader, useToast } from '../components/ui';
import { get, patch } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

export default function Departments() {
  const { t, errText, fmt } = useT(); const label = useLabel(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['departments'], queryFn: () => get('/departments') }); const teams = useQuery({ queryKey: ['teams'], queryFn: () => get('/teams'), enabled: can('team.read.all') });
  const toggle = async (d: any) => { try { await patch(`/departments/${d.id}`, { isActive: !d.isActive }); qc.invalidateQueries({ queryKey: ['departments'] }); } catch (e) { toast(errText(e), true); } };
  return (
    <div>
      <PageHeader title={t('nav.departments')} subtitle={t('departmentsSub')} />
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} cols={[
        { head: t('name'), cell: (d: any) => <strong>{label('dept', d.type)}</strong> }, { head: t('nav.teams'), cell: (d: any) => fmt.num((teams.data?.data ?? []).filter((x: any) => x.department.id === d.id).length) },
        { head: t('status'), cell: (d: any) => <Badge tone={d.isActive ? 'ok' : 'danger'}>{d.isActive ? t('active') : t('inactive')}</Badge> },
        { head: '', cell: (d: any) => can('department.manage') && <Button small onClick={() => toggle(d)}>{d.isActive ? t('deactivate') : t('activate')}</Button> },
      ]} /></Card>
    </div>
  );
}
