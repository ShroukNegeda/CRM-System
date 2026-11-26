import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, Empty, Field, Money, PageHeader, Skeleton, useToast } from '../components/ui';
import { get, mediaUrl, patch, post, upload } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useT } from '../lib/i18n';
import { paymentDateLabel } from '../lib/payment-date';

const METHODS = ['CASH', 'BANK_TRANSFER', 'CARD', 'OTHER'];
const today = () => new Date().toISOString().slice(0, 10);

export default function Payments() {
  const { t, errText, fmt } = useT(); const { can, me } = useAuth(); const toast = useToast(); const qc = useQueryClient();
  const [fileId, setFileId] = useState(''); const [amount, setAmount] = useState(''); const [purpose, setPurpose] = useState(''); const [method, setMethod] = useState('BANK_TRANSFER'); const [notes, setNotes] = useState('');
  const [fileSearch, setFileSearch] = useState('');
  const [requestStatus, setRequestStatus] = useState(''); const [transactionSearch, setTransactionSearch] = useState(''); const [transactionCurrency, setTransactionCurrency] = useState('');
  const [accountName, setAccountName] = useState(''); const [accountCode, setAccountCode] = useState(''); const [accountDescription, setAccountDescription] = useState(''); const [accountCurrency, setAccountCurrency] = useState('EGP');
  const [receiptFor, setReceiptFor] = useState<any>(null); const [expanded, setExpanded] = useState<string | null>(null);
  const [received, setReceived] = useState(''); const [paymentDate, setPaymentDate] = useState(today()); const [accountId, setAccountId] = useState(''); const [reference, setReference] = useState(''); const [receiptMethod, setReceiptMethod] = useState('BANK_TRANSFER'); const [receiptNotes, setReceiptNotes] = useState(''); const [proof, setProof] = useState<File | null>(null);
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [filterType, setFilterType] = useState(''); const [filterMethod, setFilterMethod] = useState(''); const [filterAccount, setFilterAccount] = useState('');
  const requests = useQuery({ queryKey: ['payment-requests', requestStatus, fileSearch], queryFn: () => get('/payments/requests', { limit: 100, status: requestStatus || undefined, search: fileSearch || undefined }) });
  const files = useQuery({ queryKey: ['payment-files', fileSearch], queryFn: () => get('/files', { limit: 100, search: fileSearch }), enabled: can('payment.request.send') });
  const accounts = useQuery({ queryKey: ['treasury-accounts'], queryFn: () => get('/payments/accounts'), enabled: can('payment.read', 'payment.confirm', 'treasury.accounts.view', 'treasury.receipts.create') });
  const summary = useQuery({ queryKey: ['payment-summary'], queryFn: () => get('/payments/summary'), enabled: can('payment.read', 'payment.confirm', 'treasury.reports.view') });
  const transactions = useQuery({ queryKey: ['payment-transactions', from, to, filterType, filterMethod, filterAccount, transactionSearch, transactionCurrency], queryFn: () => get('/payments/transactions', { limit: 100, from: from || undefined, to: to ? `${to}T23:59:59.999Z` : undefined, type: filterType || undefined, method: filterMethod, accountId: filterAccount, search: transactionSearch || undefined, currency: transactionCurrency || undefined }), enabled: can('payment.read', 'payment.request.send', 'payment.confirm', 'treasury.transactions.view', 'treasury.receipts.create') });
  const eligibleFiles = useMemo(() => (files.data?.data ?? []).filter((f: any) => Number(f.contract?.remainingAmount ?? 0) > 0), [files.data]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['payment-requests'] }); qc.invalidateQueries({ queryKey: ['payment-transactions'] }); qc.invalidateQueries({ queryKey: ['treasury-accounts'] }); qc.invalidateQueries({ queryKey: ['files'] }); qc.invalidateQueries({ queryKey: ['file'] }); };
  const create = useMutation({ mutationFn: () => post('/payments/requests', { fileId, amount, purpose, method, notes: notes || undefined }), onSuccess: () => { setFileId(''); setAmount(''); setPurpose(''); setNotes(''); toast(t('requestCreated')); refresh(); }, onError: (e) => toast(errText(e), true) });
  const createAccount = useMutation({ mutationFn: () => post('/payments/accounts', { name: accountName, code: accountCode || undefined, description: accountDescription || undefined, currency: accountCurrency.toUpperCase() }), onSuccess: () => { setAccountName(''); setAccountCode(''); setAccountDescription(''); toast(t('accountCreated')); refresh(); }, onError: (e) => toast(errText(e), true) });
  const confirm = useMutation({ mutationFn: async () => {
    const fd = new FormData(); fd.set('amount', received); fd.set('expectedVersion', String(receiptFor.version)); fd.set('paymentDate', paymentDate); fd.set('method', receiptMethod); fd.set('treasuryAccountId', accountId);
    if (reference) fd.set('transactionReference', reference); if (receiptNotes) fd.set('notes', receiptNotes); if (proof) fd.set('proof', proof);
    return upload(`/payments/requests/${receiptFor.id}/receipts`, fd);
  }, onSuccess: () => { setReceiptFor(null); setReceived(''); setReference(''); setReceiptNotes(''); setProof(null); toast(t('paymentConfirmed')); refresh(); }, onError: (e) => toast(errText(e), true) });
  const action = async (path: string, body?: unknown, success?: string) => { try { await post(path, body); if (success) toast(t(success)); refresh(); } catch (e) { toast(errText(e), true); } };
  const setAccountStatus = async (id: string, isActive: boolean) => { try { await patch(`/payments/accounts/${id}/status`, { isActive }); toast(t(isActive ? 'accountActivated' : 'accountDeactivated')); refresh(); } catch (e) { toast(errText(e), true); } };
  const selectedFile = eligibleFiles.find((f: any) => f.id === fileId);
  const requestOutstanding = (r: any) => Math.max(0, Number(r.amountRequested ?? r.file.contract?.remainingAmount ?? 0) - (r.payments ?? []).filter((p: any) => p.status === 'CONFIRMED').reduce((s: number, p: any) => s + Number(p.amount), 0));

  return <div>
    <PageHeader title={t('nav.payments')} subtitle={t('paymentsSub')} />
    {summary.data?.data && <div className="grid cols-3">
      {(summary.data.data.totalsByCurrency ?? []).map((x: any) => <Card key={x.currency} title={`${t('confirmedIncoming')} · ${x.currency}`}><strong><Money v={x.amount} cur={x.currency} /></strong></Card>)}
      <Card title={t('pendingPaymentRequests')}><strong>{summary.data.data.requestCounts?.OPEN ?? 0}</strong></Card>
      <Card title={t('partiallyPaidRequests')}><strong>{summary.data.data.requestCounts?.PARTIALLY_PAID ?? 0}</strong></Card>
    </div>}
    {can('payment.request.send') && <Card title={t('createPaymentRequest')}>
      <Field label={t('search')}><input value={fileSearch} onChange={(e) => setFileSearch(e.target.value)} /></Field>
      {!eligibleFiles.length ? <Empty icon="file" text={t('noContractsDue')} /> : <div className="grid cols-2">
        <Field label={t('contract')}><select value={fileId} onChange={(e) => { setFileId(e.target.value); const f = eligibleFiles.find((x: any) => x.id === e.target.value); setAmount(f?.contract?.remainingAmount ?? ''); }}><option value="">{t('selectContract')}</option>{eligibleFiles.map((f: any) => <option key={f.id} value={f.id}>{f.referenceNumber} · {f.customer?.fullName} · {f.contract.currency} {f.contract.remainingAmount}</option>)}</select></Field>
        <Field label={t('requestedAmount')}><input type="number" min="0.01" max={selectedFile?.contract?.remainingAmount} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} dir="ltr" /></Field>
        <Field label={t('paymentPurpose')}><input value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={120} /></Field>
        <Field label={t('paymentMethod')}><select value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}</select></Field>
        <Field label={t('notes')}><input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} /></Field>
        {selectedFile && <p className="muted small">{t('contractSummary')}: {t('total')} <Money v={selectedFile.contract.totalAmount} cur={selectedFile.contract.currency} /> · {t('paid')} <Money v={selectedFile.contract.paidAmount} cur={selectedFile.contract.currency} /> · {t('remaining')} <Money v={selectedFile.contract.remainingAmount} cur={selectedFile.contract.currency} /></p>}
        <div className="row end"><Button variant="primary" disabled={!fileId || !(Number(amount) > 0) || Number(amount) > Number(selectedFile?.contract?.remainingAmount ?? 0) || purpose.trim().length < 2 || create.isPending} onClick={() => create.mutate()}>{t('create')}</Button></div>
      </div>}
    </Card>}

    <Card title={t('paymentRequests')} pad={false}>
      <div className="row" style={{ padding: 12, flexWrap: 'wrap' }}><Field label={t('search')}><input value={fileSearch} onChange={(e) => setFileSearch(e.target.value)} placeholder={t('customerOrContract')} /></Field><Field label={t('status')}><select value={requestStatus} onChange={(e) => setRequestStatus(e.target.value)}><option value="">{t('all')}</option>{['OPEN', 'PARTIALLY_PAID', 'PAID', 'REJECTED', 'CANCELLED'].map((x) => <option key={x} value={x}>{t(`prs.${x}`, x)}</option>)}</select></Field></div>
      {requests.isLoading ? <Skeleton rows={4} /> : !requests.data?.data?.length ? <Empty icon="wallet" text={t('noPaymentRequests')} /> : <div className="stack" style={{ gap: 0 }}>
        {requests.data.data.map((r: any) => <div key={r.id} style={{ padding: 16, borderBottom: '1px solid var(--border)' }}>
          <div className="row between" style={{ flexWrap: 'wrap' }}><div><strong>{r.file.referenceNumber}</strong> · {r.file.customer?.fullName} · {r.purpose}<div className="muted small">{fmt.dateTime(r.createdAt)} · {t('requestedBy')}: {r.requestedBy?.fullName ?? '—'} · {t('paymentMethod')}: {r.method ? t(`method.${r.method}`) : '—'}</div></div><div className="row"><Badge tone={r.status === 'PAID' || r.status === 'CONFIRMED' ? 'ok' : r.status === 'REJECTED' || r.status === 'CANCELLED' ? 'danger' : 'warn'}>{t(`prs.${r.status}`, r.status)}</Badge><strong><Money v={r.amountRequested} cur={r.file.contract?.currency} /></strong><Button small onClick={() => setExpanded(expanded === r.id ? null : r.id)}>{t('details')}</Button>
            {can('payment.confirm', 'treasury.receipts.create') && !['PAID', 'REJECTED', 'CANCELLED'].includes(r.status) && <Button small variant="primary" onClick={() => { setReceiptFor(r); setReceived(String(requestOutstanding(r) || r.file.contract?.remainingAmount || '')); setAccountId(''); setPaymentDate(today()); }}>{t('recordReceipt')}</Button>}
            {can('payment.confirm', 'treasury.requests.review') && !['PAID', 'REJECTED', 'CANCELLED', 'PARTIALLY_PAID'].includes(r.status) && <Button small variant="danger" onClick={() => { const reason = window.prompt(t('rejectionReason')); if (reason?.trim()) void action(`/payments/requests/${r.id}/reject`, { reason }, 'requestRejected'); }}>{t('rejectRequest')}</Button>}
            {r.requestedById === me?.id && !['PAID', 'REJECTED', 'CANCELLED'].includes(r.status) && <Button small onClick={() => void action(`/payments/requests/${r.id}/cancel`, undefined, 'requestCancelled')}>{t('cancelRequest')}</Button>}
          </div></div>
          {expanded === r.id && (
            <div style={{ marginTop: 12 }}>
              <div className="grid cols-2">
                <Card><dl className="kv">
                  <dt>{t('total')}</dt><dd><Money v={r.file.contract?.totalAmount} cur={r.file.contract?.currency} /></dd>
                  <dt>{t('paid')}</dt><dd><Money v={r.file.contract?.paidAmount} cur={r.file.contract?.currency} /></dd>
                  <dt>{t('remaining')}</dt><dd><strong><Money v={r.file.contract?.remainingAmount} cur={r.file.contract?.currency} /></strong></dd>
                  <dt>{t('notes')}</dt><dd>{r.notes || '—'}</dd>
                  {r.rejectionReason && <><dt>{t('rejectionReason')}</dt><dd>{r.rejectionReason}</dd></>}
                </dl></Card>
                <Card title={t('receiptHistory')}>
                  {r.payments?.length ? r.payments.map((p: any) => (
                    <div className="row between" key={p.id}>
                      <span>{paymentDateLabel(p.paymentDate, fmt.date, t('paymentDateUnknown'))} · {p.treasuryAccount?.name ?? '—'} · {p.transactionReference ?? '—'}</span>
                      <strong><Money v={p.amount} cur={p.treasuryAccount?.currency ?? r.file.contract?.currency} /></strong>
                      {p.notes && <span className="muted small">{p.notes}</span>}
                      {p.proofs?.map((proof: any) => <a key={proof.id} className="btn sm" href={mediaUrl(proof.url)} target="_blank" rel="noreferrer">{proof.name ?? t('proofAttachment')}</a>)}
                    </div>
                  )) : <span className="muted">{t('noReceipts')}</span>}
                </Card>
              </div>
            </div>
          )}
        </div>)}
      </div>}
    </Card>

    {can('payment.read', 'payment.confirm', 'treasury.accounts.view', 'treasury.receipts.create') && <Card title={t('treasuryAccounts')}>
      {can('payment.confirm', 'treasury.accounts.create') && <div className="row" style={{ marginBottom: 14, flexWrap: 'wrap' }}><Field label={t('accountName')}><input value={accountName} onChange={(e) => setAccountName(e.target.value)} maxLength={80} /></Field><Field label={t('accountCode')}><input value={accountCode} onChange={(e) => setAccountCode(e.target.value)} maxLength={24} /></Field><Field label={t('currency')}><input value={accountCurrency} onChange={(e) => setAccountCurrency(e.target.value.toUpperCase().slice(0, 3))} maxLength={3} dir="ltr" /></Field><Field label={t('description')}><input value={accountDescription} onChange={(e) => setAccountDescription(e.target.value)} maxLength={500} /></Field><Button variant="primary" disabled={accountName.trim().length < 2 || !/^[A-Z]{3}$/.test(accountCurrency) || createAccount.isPending} onClick={() => createAccount.mutate()}>{t('createAccount')}</Button><span className="muted small">{t('accountsStartAtZero')}</span></div>}
      {accounts.isLoading ? <Skeleton rows={2} /> : !accounts.data?.data?.length ? <Empty icon="wallet" text={t('noTreasuryAccounts')} /> : <div className="grid cols-3">{accounts.data.data.map((a: any) => <Card key={a.id}><strong>{a.name}</strong><div className="muted small">{a.code ? `${a.code} · ` : ''}{a.currency} · {a.isActive ? t('active') : t('inactive')}</div>{a.description && <div className="muted small">{a.description}</div>}<div className="muted small">{t('createdBy')}: {a.createdBy?.fullName ?? '—'}</div><div style={{ marginTop: 8 }}><Money v={a.balance} cur={a.currency} /></div>{can('payment.confirm', 'treasury.accounts.manage') && <Button small onClick={() => void setAccountStatus(a.id, !a.isActive)}>{t(a.isActive ? 'deactivate' : 'activate')}</Button>}</Card>)}</div>}
    </Card>}

    <Card title={t('transactions')}>
      <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}><Field label={t('search')}><input value={transactionSearch} onChange={(e) => setTransactionSearch(e.target.value)} placeholder={t('customerOrContract')} /></Field><Field label={t('currency')}><input value={transactionCurrency} onChange={(e) => setTransactionCurrency(e.target.value.toUpperCase().slice(0, 3))} maxLength={3} /></Field><Field label={t('dateFrom')}><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label={t('dateTo')}><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field><Field label={t('transactionType')}><select value={filterType} onChange={(e) => setFilterType(e.target.value)}><option value="">{t('all')}</option><option value="INCOMING">{t('incoming')}</option></select></Field><Field label={t('paymentMethod')}><select value={filterMethod} onChange={(e) => setFilterMethod(e.target.value)}><option value="">{t('all')}</option>{METHODS.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}</select></Field><Field label={t('treasuryAccount')}><select value={filterAccount} onChange={(e) => setFilterAccount(e.target.value)}><option value="">{t('all')}</option>{(accounts.data?.data ?? []).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field></div>
      {transactions.isLoading ? <Skeleton rows={3} /> : !transactions.data?.data?.length ? <Empty icon="wallet" text={t('noTransactions')} /> : <div className="stack">{transactions.data.data.map((p: any) => <div className="row between" key={p.id}><span><strong>{p.file.referenceNumber}</strong> · {p.file.serviceType} · {paymentDateLabel(p.paymentDate, fmt.dateTime, t('paymentDateUnknown'))}<div className="muted small">{t(`method.${p.method}`, p.method)} · {p.treasuryAccount?.name ?? '—'} · {p.transactionReference ?? '—'}</div></span><strong><Money v={p.amount} cur={p.currency} /></strong></div>)}</div>}
    </Card>

    {receiptFor && <div className="modal-bg" role="dialog" aria-modal="true"><div className="modal"><div className="mh"><h3>{t('recordReceipt')} · {receiptFor.file.referenceNumber}</h3><Button small onClick={() => setReceiptFor(null)}>{t('close')}</Button></div>
      <p className="muted small">{t('contractSummary')}: {t('total')} <Money v={receiptFor.file.contract?.totalAmount} cur={receiptFor.file.contract?.currency} /> · {t('remaining')} <Money v={receiptFor.file.contract?.remainingAmount} cur={receiptFor.file.contract?.currency} /></p>
      <Field label={t('receivedAmount')}><input type="number" min="0.01" max={receiptFor.file.contract?.remainingAmount} step="0.01" value={received} onChange={(e) => setReceived(e.target.value)} dir="ltr" /></Field>
      <Field label={t('receivedDate')}><input type="date" value={paymentDate} max={today()} onChange={(e) => setPaymentDate(e.target.value)} /></Field>
      <Field label={t('paymentMethod')}><select value={receiptMethod} onChange={(e) => setReceiptMethod(e.target.value)}>{METHODS.map((m) => <option key={m} value={m}>{t(`method.${m}`)}</option>)}</select></Field>
      <Field label={t('treasuryAccount')}><select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">{t('selectPlaceholder')}</option>{(accounts.data?.data ?? []).filter((a: any) => a.isActive && a.currency === receiptFor.file.contract?.currency).map((a: any) => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}</select></Field>
      <Field label={t('transactionReference')}><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} /></Field>
      <Field label={t('notes')}><input value={receiptNotes} onChange={(e) => setReceiptNotes(e.target.value)} maxLength={1000} /></Field>
      <Field label={t('proofAttachment')}><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.doc,.docx" onChange={(e) => setProof(e.target.files?.[0] ?? null)} /></Field>
      <div className="row end"><Button onClick={() => setReceiptFor(null)}>{t('cancel')}</Button><Button variant="primary" disabled={!accountId || !(Number(received) > 0) || Number(received) > Number(receiptFor.file.contract?.remainingAmount ?? 0) || confirm.isPending} onClick={() => confirm.mutate()}>{t('confirmReceipt')}</Button></div>
    </div></div>}
  </div>;
}
