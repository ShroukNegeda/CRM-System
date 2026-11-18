import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { DataTable } from '../components/DataTable';
import { Icon } from '../components/Icon';
import { Badge, Button, Card, Check, Empty, Field, Modal, PageHeader, Segmented, useToast } from '../components/ui';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useT } from '../lib/i18n';

export default function Tasks() {
  const { t, errText, fmt } = useT(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const [scope, setScope] = useState<'mine' | 'team'>('mine'); const [overdue, setOverdue] = useState(false); const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['tasks', scope, overdue], queryFn: () => get('/tasks', { scope, overdue: overdue || undefined, limit: 100 }) });
  const done = async (id: string) => { try { await post(`/tasks/${id}/complete`); qc.invalidateQueries({ queryKey: ['tasks'] }); } catch (e) { toast(errText(e), true); } };
  return (
    <div>
      <PageHeader title={t('nav.tasks')} subtitle={t('tasksSub')} actions={<Button variant="primary" onClick={() => setOpen(true)}><Icon name="plus" size={16} />{t('newTask')}</Button>} />
      <div className="row" style={{ marginBottom: 14 }}>
        <Segmented value={scope} onChange={setScope} items={[['mine', t('mine')], ...(can('file.reassign.team', 'file.reassign.all') ? [['team', t('team')] as ['team', string]] : [])]} />
        <Check label={t('overdue')} checked={overdue} onChange={setOverdue} />
      </div>
      <Card pad={false}><DataTable loading={q.isLoading} rows={q.data?.data} empty={<Empty icon="check" />} cols={[
        { head: t('title'), cell: (r: any) => r.title }, { head: t('due'), cell: (r: any) => r.dueAt ? <Badge tone={new Date(r.dueAt) < new Date() ? 'danger' : undefined}>{fmt.dateTime(r.dueAt)}</Badge> : '—' },
        { head: '', cell: (r: any) => <Button small onClick={() => done(r.id)}><Icon name="ok" size={15} />{t('markDone')}</Button> },
      ]} /></Card>
      {open && <NewTask onClose={() => setOpen(false)} />}
    </div>
  );
}
function NewTask({ onClose }: { onClose: () => void }) {
  const { t, errText } = useT(); const qc = useQueryClient(); const toast = useToast(); const [title, setTitle] = useState(''); const [dueAt, setDue] = useState('');
  return (
    <Modal title={t('newTask')} onClose={onClose}>
      <Field label={t('title')}><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label={t('due')}><input type="datetime-local" value={dueAt} onChange={(e) => setDue(e.target.value)} dir="ltr" /></Field>
      <div className="row end"><Button onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={title.length < 2} onClick={async () => { try { await post('/tasks', { title, dueAt: dueAt ? new Date(dueAt).toISOString() : undefined }); qc.invalidateQueries({ queryKey: ['tasks'] }); onClose(); } catch (e) { toast(errText(e), true); } }}>{t('create')}</Button></div>
    </Modal>
  );
}
