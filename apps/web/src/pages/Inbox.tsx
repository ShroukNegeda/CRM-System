import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ContractForm, emptyContract, previewContract, toPayload } from '../components/ContractForm';
import { Icon } from '../components/Icon';
import { Avatar, Badge, Button, Empty, Field, MaskedPhone, Modal, Skeleton, Status, useToast } from '../components/ui';
import { get, mediaUrl, patch, post, uploadWithProgress } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLabel, useT } from '../lib/i18n';

const tick: Record<string, string> = { QUEUED: '🕓', SENT: '✓', DELIVERED: '✓✓', READ: '✓✓', FAILED: '⚠' };
const VIEWS = ['all', 'unread', 'unassigned', 'escalated'] as const;

export default function Inbox() {
  const { t, errText, fmt } = useT(); const label = useLabel(); const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast();
  const [sel, setSel] = useState<string | null>(null);
  const [f, setF] = useState({ search: '', channel: '', qualification: '', from: '', to: '', view: 'all' as (typeof VIEWS)[number] });
  const query = { search: f.search, channel: f.channel, qualification: f.qualification, from: f.from ? new Date(f.from).toISOString() : undefined, to: f.to ? new Date(f.to + 'T23:59:59').toISOString() : undefined, unassigned: f.view === 'unassigned' || undefined, escalated: f.view === 'escalated' || undefined, unread: f.view === 'unread' || undefined, limit: 50 };
  const list = useQuery({ queryKey: ['conversations', query], queryFn: () => get('/conversations', query) });
  const conv = useQuery({ queryKey: ['conversation', sel], queryFn: () => get(`/conversations/${sel}`), enabled: !!sel });
  const msgs = useQuery({ queryKey: ['messages', sel], queryFn: () => get(`/conversations/${sel}/messages`, { limit: 100 }), enabled: !!sel });
  const notes = useQuery({ queryKey: ['notes', sel], queryFn: () => get(`/conversations/${sel}/notes`), enabled: !!sel && can('conversation.note.read') });
  useEffect(() => { if (sel) post(`/conversations/${sel}/read`).then(() => qc.invalidateQueries({ queryKey: ['conversations'] })).catch(() => {}); }, [sel, msgs.data?.data?.length, qc]);

  const refresh = () => { for (const k of ['messages', 'notes', 'conversation']) qc.invalidateQueries({ queryKey: [k, sel] }); qc.invalidateQueries({ queryKey: ['conversations'] }); };
  const [text, setText] = useState(''); const [noteMode, setNoteMode] = useState(false); const [tplOpen, setTplOpen] = useState(false); const [fileModal, setFileModal] = useState(false); const [pct, setPct] = useState<number | null>(null); const [emojiOpen, setEmojiOpen] = useState(false);
  const send = useMutation({
    mutationFn: () => (noteMode ? post(`/conversations/${sel}/notes`, { body: text }) : post(`/conversations/${sel}/messages`, { text })),
    onSuccess: () => { setText(''); refresh(); }, onError: (e) => toast(errText(e), true),
  });
  const attach = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('file', file); setPct(0); return uploadWithProgress(`/conversations/${sel}/messages/media`, fd, setPct); },
    onSuccess: refresh, onError: (e) => toast(errText(e), true), onSettled: () => setPct(null),
  });
  const help = useMutation({ mutationFn: () => post(`/conversations/${sel}/help-request`, {}), onSuccess: () => { toast(t('escalated')); refresh(); }, onError: (e) => toast(errText(e), true) });
  const qual = useMutation({ mutationFn: (q: string) => patch(`/conversations/${sel}/qualification`, { qualification: q }), onSuccess: refresh });
  const status = useMutation({ mutationFn: (s: string) => patch(`/conversations/${sel}/status`, { status: s }), onSuccess: refresh, onError: (e) => toast(errText(e), true) });

  const c = conv.data?.data;
  const timeline = useMemo(() => {
    const m = [...(msgs.data?.data ?? [])].reverse().map((x: any) => ({ ...x, at: x.sentAt, kind: 'msg' }));
    const n = (notes.data?.data ?? []).map((x: any) => ({ ...x, at: x.createdAt, kind: 'note' }));
    return [...m, ...n].sort((a, b) => +new Date(a.at) - +new Date(b.at));
  }, [msgs.data, notes.data]);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [timeline.length, sel]);

  return (
    <>
      <div className={`inbox ${sel ? 'has-sel' : ''}`}>
        {/* ---- list ---- */}
        <div className="col">
          <div className="filters">
            <div className="input-icon"><Icon name="search" size={16} /><input placeholder={t('search')} value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })} aria-label={t('search')} /></div>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <select aria-label={t('channel')} value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}><option value="">{t('allChannels')}</option><option value="WHATSAPP">{label('ch', 'WHATSAPP')}</option><option value="MESSENGER">{label('ch', 'MESSENGER')}</option></select>
              <select aria-label={t('qualification')} value={f.qualification} onChange={(e) => setF({ ...f, qualification: e.target.value })}><option value="">{t('allQualifications')}</option>{['POTENTIAL', 'NOT_POTENTIAL', 'UNSET'].map((q) => <option key={q} value={q}>{label('q', q)}</option>)}</select>
            </div>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="date" aria-label={t('dateFrom')} title={t('dateFrom')} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
              <input type="date" aria-label={t('dateTo')} title={t('dateTo')} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
            </div>
            <div className="row" style={{ gap: 6 }}>{VIEWS.map((v) => <Button key={v} small variant={f.view === v ? 'primary' : undefined} onClick={() => setF({ ...f, view: v })}>{t(`view_${v}`)}</Button>)}</div>
          </div>
          <div className="conv-list">
            {list.isLoading && <Skeleton rows={6} />}
            {!list.isLoading && !(list.data?.data ?? []).length && <Empty icon="chat" />}
            {(list.data?.data ?? []).map((x: any) => (
              <div key={x.id} className={`conv ${sel === x.id ? 'sel' : ''}`} onClick={() => setSel(x.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(x.id)}>
                <Avatar name={x.contactName} />
                <div className="body">
                  <div className="top"><span className="nm">{x.contactName ?? t('unknownContact')}</span><span className="muted small nowrap">{x.lastMessageAt ? fmt.time(x.lastMessageAt) : ''}</span></div>
                  <div className="prev">{x.lastMessagePreview}</div>
                  <div className="tags"><Badge tone="info">{label('ch', x.channel)}</Badge><span className="muted small">{x.channelAccount?.displayName}</span>{x.isEscalated && <Badge tone="danger">{t('cs.ESCALATED')}</Badge>}{x.unreadCount > 0 && <span className="unread" style={{ marginInlineStart: 'auto' }}>{x.unreadCount}</span>}</div>
                </div>
              </div>))}
          </div>
        </div>

        {/* ---- chat ---- */}
        <div className="col">
          {!sel || !c ? <div className="empty" style={{ margin: 'auto' }}>{sel ? <Skeleton rows={3} /> : <><Icon name="chat" size={44} /><div>{t('inboxEmpty')}</div></>}</div> : (<>
            <div className="chat-head">
              <Button small icon variant="ghost" className="back-btn" onClick={() => setSel(null)} aria-label={t('back')}><Icon name="back" /></Button>
              <Avatar name={c.contactName} />
              <div className="grow" style={{ minWidth: 140 }}><strong>{c.contactName ?? t('unknownContact')}</strong> <MaskedPhone value={c.phone} /><div className="muted small">{c.channelAccount?.displayName} · {c.assignee?.fullName ?? t('unassigned')}</div></div>
              <div className="row">
                {can('conversation.qualify') && <select className="auto" aria-label={t('qualification')} value={c.qualification} onChange={(e) => qual.mutate(e.target.value)} style={{ width: 'auto' }}>{['UNSET', 'POTENTIAL', 'NOT_POTENTIAL'].map((q) => <option key={q} value={q}>{label('q', q)}</option>)}</select>}
                {can('conversation.reply') && <select className="auto" aria-label={t('conversationStatus')} value={c.status === 'ESCALATED' ? 'OPEN' : c.status} onChange={(e) => status.mutate(e.target.value)} style={{ width: 'auto' }}>{['OPEN', 'PENDING', 'CLOSED'].map((s) => <option key={s} value={s}>{label('cs', s)}</option>)}</select>}
                {can('conversation.help.request') && !c.isEscalated && <Button small onClick={() => help.mutate()}><Icon name="headset" size={16} />{t('helpLeader')}</Button>}
                {c.isEscalated && <Badge tone="danger">{t('escalated')}</Badge>}
              </div>
            </div>
            <div className="msgs">
              {timeline.map((m: any) => m.kind === 'note'
                ? <div key={'n' + m.id} className="msg note"><strong className="row" style={{ gap: 6 }}><Icon name="note" size={15} />{t('internalNote')}</strong><div>{m.body}</div><div className="meta">{fmt.dateTime(m.at)}</div></div>
                : <div key={m.id} className={`msg ${m.direction === 'OUTBOUND' ? 'out' : ''}`}>
                    {m.attachments?.map((a: any) => a.mimeType.startsWith('image/') ? <img key={a.id} src={mediaUrl(a.url)} alt={a.name ?? 'attachment'} /> : <div key={a.id}><a href={mediaUrl(a.url)} target="_blank" rel="noreferrer"><Icon name="paperclip" size={15} /> {a.name ?? a.mimeType}</a></div>)}
                    {m.body}
                    <div className="meta">{fmt.time(m.sentAt)} {m.direction === 'OUTBOUND' && <span title={m.errorCode ?? m.deliveryStatus} style={{ color: m.deliveryStatus === 'READ' ? 'var(--primary)' : m.deliveryStatus === 'FAILED' ? 'var(--danger)' : undefined }}>{tick[m.deliveryStatus]}</span>}</div>
                  </div>)}
              <div ref={endRef} />
            </div>
            {!c.windowOpen && <div className="alert" style={{ margin: '0 14px 8px' }}><Icon name="alert" />{t('windowClosed')} {can('conversation.reply') && <Button small onClick={() => setTplOpen(true)}>{t('template')}</Button>}</div>}
            {pct !== null && <div style={{ padding: '0 14px' }}><div className="muted" style={{ fontSize: 12 }}>{t('uploading')} {pct}%</div><div className="progress" role="progressbar" aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div></div>}
            <div className={`composer ${noteMode ? 'note' : ''}`} style={{ position: 'relative' }}>
              {emojiOpen && <div className="emoji-pop">{['😀', '😊', '🙏', '👍', '✅', '❤️', '🎉', '✈️', '🌍', '📅', '📎', '💳', '📄', '🛂', '⏰', '🙌'].map((e) => <button key={e} type="button" onClick={() => { setText((x) => x + e); setEmojiOpen(false); }}>{e}</button>)}</div>}
              <textarea aria-label={t('typeMessage')} placeholder={noteMode ? t('internalNoteHint') : t('typeMessage')} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && text.trim()) { e.preventDefault(); send.mutate(); } }} />
              <div className="row between" style={{ marginTop: 8 }}>
                <div className="row">
                  {can('conversation.note.create') && <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={noteMode} onChange={(e) => setNoteMode(e.target.checked)} /><Icon name="note" size={15} />{t('internalNote')}</label>}
                  {!noteMode && can('conversation.reply') && <label className="btn sm icon" title={t('attach')}><Icon name="paperclip" size={16} /><input type="file" hidden onChange={(e) => e.target.files?.[0] && attach.mutate(e.target.files[0])} /></label>}
                  {can('conversation.reply') && <Button small icon variant="ghost" title={t('emoji')} aria-label={t('emoji')} onClick={() => setEmojiOpen(!emojiOpen)}><Icon name="smile" size={16} /></Button>}
                  {!noteMode && can('conversation.reply') && <Button small onClick={() => setTplOpen(true)}>{t('template')}</Button>}
                </div>
                <Button variant="primary" disabled={!text.trim() || send.isPending || (!noteMode && !can('conversation.reply'))} onClick={() => send.mutate()}><Icon name="send" size={16} />{noteMode ? t('addNote') : t('send')}</Button>
              </div>
            </div>
          </>)}
        </div>

        {/* ---- customer pane ---- */}
        <div className="col side-pane">
          {c && (<>
            <div className="row" style={{ marginBottom: 14 }}><Avatar name={c.contactName} size="lg" /><div><strong>{c.contactName ?? t('unknownContact')}</strong><div><MaskedPhone value={c.phone} /></div></div></div>
            <dl className="kv" style={{ gridTemplateColumns: '110px 1fr' }}>
              <dt>{t('channel')}</dt><dd>{label('ch', c.channel)}</dd><dt>{t('qualification')}</dt><dd><Status kind="q" value={c.qualification} /></dd>
              <dt>{t('status')}</dt><dd><Status kind="cs" value={c.status} /></dd><dt>{t('assignedTo')}</dt><dd>{c.assignee?.fullName ?? t('unassigned')}</dd>
            </dl>
            {can('conversation.assign') && <div style={{ marginTop: 16 }}><AssignBox convId={c.id} teamId={c.teamId} current={c.assigneeId} onDone={refresh} /></div>}
            {can('file.create') && <Button variant="primary" block onClick={() => setFileModal(true)}><Icon name="file" size={16} />{t('createFile')}</Button>}
          </>)}
        </div>
      </div>
      {fileModal && c && <CreateFileModal conv={c} onClose={() => setFileModal(false)} />}
      {tplOpen && sel && <TemplateModal convId={sel} onClose={() => setTplOpen(false)} onSent={refresh} />}
    </>
  );
}

function AssignBox({ convId, teamId, current, onDone }: { convId: string; teamId: string; current: string | null; onDone: () => void }) {
  const { t, errText } = useT(); const toast = useToast();
  const users = useQuery({ queryKey: ['team-users', teamId], queryFn: () => get('/users', { teamId, status: 'ACTIVE', limit: 100 }) });
  return (
    <Field label={t('assignedTo')}>
      <select value={current ?? ''} onChange={async (e) => { try { await post(`/conversations/${convId}/assign`, { userId: e.target.value || null }); onDone(); } catch (x) { toast(errText(x), true); } }}>
        <option value="">{t('unassigned')}</option>{(users.data?.data ?? []).map((u: any) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
      </select>
    </Field>
  );
}
function TemplateModal({ convId, onClose, onSent }: { convId: string; onClose: () => void; onSent: () => void }) {
  const { t, errText } = useT(); const toast = useToast();
  const q = useQuery({ queryKey: ['templates', convId], queryFn: () => get(`/conversations/${convId}/templates`) });
  return (
    <Modal title={t('chooseTemplate')} onClose={onClose}>
      {q.isLoading ? <Skeleton rows={3} /> : !q.data?.data?.length ? <Empty text={t('noTemplates')} /> : (
        <div className="stack">{q.data.data.map((tp: any) => (
          <div key={`${tp.name}-${tp.language}`} className="card pad row between">
            <div><strong>{tp.name}</strong> <Badge>{tp.language}</Badge><div className="muted small">{tp.body}</div></div>
            <Button variant="primary" small onClick={async () => { try { await post(`/conversations/${convId}/messages/template`, { name: tp.name, language: tp.language }); onSent(); onClose(); } catch (e) { toast(errText(e), true); } }}>{t('send')}</Button>
          </div>))}</div>)}
    </Modal>
  );
}
function CreateFileModal({ conv, onClose }: { conv: any; onClose: () => void }) {
  const { t, errText } = useT(); const toast = useToast(); const nav = useNavigate(); const qc = useQueryClient();
  const [serviceType, setServiceType] = useState(''); const [fullName, setFullName] = useState(conv.contactName ?? ''); const [v, setV] = useState(emptyContract());
  const bad = previewContract(v).invalid || serviceType.length < 2;
  const m = useMutation({
    mutationFn: () => post('/files', { conversationId: conv.id, serviceType, fullName, ...toPayload(v) }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['files'] }); toast(`${t('fileCreated')} · ${r.data.referenceNumber}`); onClose(); nav(`/files/${r.data.id}`); }, onError: (e) => toast(errText(e), true),
  });
  return (
    <Modal title={t('createFile')} onClose={onClose}>
      <Field label={t('customerName')}><input value={fullName} onChange={(e) => setFullName(e.target.value)} /></Field>
      <Field label={t('service')}><input value={serviceType} onChange={(e) => setServiceType(e.target.value)} /></Field>
      <ContractForm value={v} onChange={setV} />
      <div className="row end" style={{ marginTop: 16 }}><Button onClick={onClose}>{t('cancel')}</Button><Button variant="primary" disabled={bad || m.isPending} onClick={() => m.mutate()}>{t('create')}</Button></div>
    </Modal>
  );
}
