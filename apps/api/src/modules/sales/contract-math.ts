import { Prisma } from '../../common/prisma.js';
import { Unprocessable } from '../../common/errors.js';

type DecValue = string | number | Prisma.Decimal;
const D = (v: DecValue | null | undefined) => new Prisma.Decimal(v ?? 0);
export type Classification = 'FULLY_PAID' | 'PARTIALLY_PAID' | 'PAY_AFTER_APPROVAL';

export interface ContractMath {
  serviceAmount: Prisma.Decimal; translationAmount: Prisma.Decimal; totalAmount: Prisma.Decimal;
  paidAmount: Prisma.Decimal; remainingAmount: Prisma.Decimal; classification: Classification;
  /** Commission is calculated on the SERVICE amount only — translation fees are excluded. */
  commissionBase: Prisma.Decimal;
}
/**
 * All contract money logic lives here (server side only; the client never sends totals or remaining).
 *   total     = service + translation
 *   remaining = total − paid
 *   paid = total → FULLY_PAID · paid = 0 → PAY_AFTER_APPROVAL · 0 < paid < total → PARTIALLY_PAID
 */
export function computeContract(input: { service: DecValue; translation?: DecValue; paid?: DecValue }): ContractMath {
  const service = D(input.service).toDecimalPlaces(2), translation = D(input.translation).toDecimalPlaces(2), paid = D(input.paid).toDecimalPlaces(2);
  if (service.lt(0) || translation.lt(0) || paid.lt(0)) throw Unprocessable('INVALID_AMOUNT', 'Amounts cannot be negative');
  if (service.lte(0)) throw Unprocessable('INVALID_AMOUNT', 'Service amount must be greater than zero');
  const total = service.plus(translation);
  if (paid.gt(total)) throw Unprocessable('PAID_EXCEEDS_TOTAL', 'Paid amount cannot exceed the contract total');
  const remaining = total.minus(paid);
  const classification: Classification = remaining.isZero() ? 'FULLY_PAID' : paid.isZero() ? 'PAY_AFTER_APPROVAL' : 'PARTIALLY_PAID';
  return { serviceAmount: service, translationAmount: translation, totalAmount: total, paidAmount: paid, remainingAmount: remaining, classification, commissionBase: service };
}
export const money = (d: DecValue | null | undefined) => D(d).toFixed(2);

/** Allowed file status transitions (single source of truth for all departments). */
export const FILE_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['AWAITING_PAYMENT', 'SENT_TO_OPERATIONS', 'CLOSED'],
  AWAITING_PAYMENT: ['DRAFT', 'SENT_TO_OPERATIONS', 'CLOSED'],
  SENT_TO_OPERATIONS: ['IN_PROGRESS'],
  IN_PROGRESS: ['WAITING_DOCUMENTS', 'WAITING_TRANSLATION', 'READY_TO_SUBMIT'],
  WAITING_DOCUMENTS: ['IN_PROGRESS', 'READY_TO_SUBMIT'],
  WAITING_TRANSLATION: ['IN_PROGRESS', 'READY_TO_SUBMIT'],
  READY_TO_SUBMIT: ['SUBMITTED', 'IN_PROGRESS'],
  SUBMITTED: ['APPROVED', 'MODIFICATION_REQUIRED', 'REJECTED'],
  MODIFICATION_REQUIRED: ['IN_PROGRESS'],
  APPROVED: ['DELIVERED'],
  REJECTED: ['IN_PROGRESS', 'CLOSED'],
  DELIVERED: ['CLOSED'],
  CLOSED: [],
};
export const canTransition = (from: string, to: string) => FILE_TRANSITIONS[from]?.includes(to) ?? false;
/** Statuses in which the sales agent may still edit the price (before the file is submitted to operations). */
export const SALES_EDITABLE = new Set(['DRAFT', 'AWAITING_PAYMENT']);
