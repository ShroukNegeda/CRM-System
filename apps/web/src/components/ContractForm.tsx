import { useMemo } from 'react';
import { useT } from '../lib/i18n';
import { Check, ClassBadge, Field, Money } from './ui';

export interface ContractValues { serviceAmount: string; translationRequired: boolean; translationAmount: string; paidAmount: string }
/** Display-only preview. The server recalculates total / remaining / classification and is the only authority. */
export function previewContract(v: ContractValues) {
  const s = Number(v.serviceAmount) || 0, tr = v.translationRequired ? Number(v.translationAmount) || 0 : 0, p = Number(v.paidAmount) || 0;
  const total = s + tr, remaining = Math.max(total - p, 0);
  const classification = remaining === 0 && total > 0 ? 'FULLY_PAID' : p === 0 ? 'PAY_AFTER_APPROVAL' : 'PARTIALLY_PAID';
  return { total, remaining, classification, invalid: s <= 0 || p > total || (v.translationRequired && tr <= 0) };
}
export function ContractForm({ value, onChange }: { value: ContractValues; onChange: (v: ContractValues) => void }) {
  const { t } = useT(); const pv = useMemo(() => previewContract(value), [value]);
  const set = (k: keyof ContractValues, x: string | boolean) => onChange({ ...value, [k]: x } as ContractValues);
  return (
    <div>
      <Field label={t('serviceAmount')}><input type="number" min="0" step="0.01" value={value.serviceAmount} onChange={(e) => set('serviceAmount', e.target.value)} dir="ltr" /></Field>
      <Check label={t('translationRequired')} checked={value.translationRequired} onChange={(v) => set('translationRequired', v)} />
      {value.translationRequired && <Field label={t('translationFee')}><input type="number" min="0" step="0.01" value={value.translationAmount} onChange={(e) => set('translationAmount', e.target.value)} dir="ltr" /></Field>}
      <Field label={t('paid')}><input type="number" min="0" step="0.01" value={value.paidAmount} onChange={(e) => set('paidAmount', e.target.value)} dir="ltr" /></Field>
      <div className="card pad" style={{ background: 'var(--surface-2)' }}>
        <div className="row between"><span className="muted">{t('total')}</span><strong><Money v={pv.total} /></strong></div>
        <div className="row between"><span className="muted">{t('remaining')}</span><strong><Money v={pv.remaining} /></strong></div>
        <div style={{ marginTop: 8 }}><ClassBadge c={pv.classification} /></div>
        <div className="muted small" style={{ marginTop: 6 }}>{t('previewNote')}</div>
        {pv.invalid && value.serviceAmount !== '' && <p className="err" style={{ marginTop: 8 }}>{t('invalidAmounts')}</p>}
      </div>
    </div>
  );
}
export const emptyContract = (): ContractValues => ({ serviceAmount: '', translationRequired: false, translationAmount: '', paidAmount: '0' });
export const toPayload = (v: ContractValues) => ({ serviceAmount: Number(v.serviceAmount), translationRequired: v.translationRequired, ...(v.translationRequired ? { translationAmount: Number(v.translationAmount) } : {}), paidAmount: Number(v.paidAmount || 0) });
