import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, PageHeader, Skeleton, useToast } from '../components/ui';
import { get, put } from '../lib/api';
import { useT } from '../lib/i18n';

export default function Settings() {
  const { t, errText } = useT(); const qc = useQueryClient(); const toast = useToast();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => get('/settings') }); const [edit, setEdit] = useState<Record<string, string>>({});
  if (q.isLoading) return <Card><Skeleton rows={6} /></Card>;
  return (
    <div>
      <PageHeader title={t('nav.settings')} subtitle={t('settingsSub')} />
      <Card pad={false}><div className="table-wrap"><table><tbody>{(q.data?.data ?? []).map((s: any) => {
        const val = edit[s.key] ?? (typeof s.value === 'string' ? s.value : JSON.stringify(s.value));
        return <tr key={s.key}><td><strong>{t(`set.${s.key}`, s.description)}</strong><div><code>{s.key}</code></div></td><td style={{ minWidth: 260 }}><input value={val} onChange={(e) => setEdit({ ...edit, [s.key]: e.target.value })} dir="ltr" /></td>
          <td><Button small variant="primary" disabled={edit[s.key] === undefined} onClick={async () => { let v: unknown = edit[s.key]; try { v = JSON.parse(edit[s.key]); } catch { /* plain string */ } try { await put(`/settings/${s.key}`, { value: v }); toast(t('saved')); setEdit(({ [s.key]: _x, ...r }) => r); qc.invalidateQueries({ queryKey: ['settings'] }); } catch (e) { toast(errText(e), true); } }}>{t('save')}</Button></td></tr>;
      })}</tbody></table></div></Card>
    </div>
  );
}
