import { describe, expect, it, vi } from 'vitest';
import { paymentDateLabel } from './payment-date';

describe('paymentDateLabel', () => {
  it('shows an explicit unknown-date label when the receipt date is absent', () => {
    const formatDate = vi.fn(() => 'formatted date');
    expect(paymentDateLabel(null, formatDate, 'Receipt date not recorded')).toBe('Receipt date not recorded');
    expect(formatDate).not.toHaveBeenCalled();
  });

  it('formats a recorded receipt date', () => {
    const formatDate = vi.fn(() => '25 Nov 2026');
    expect(paymentDateLabel('2026-11-25', formatDate, 'Receipt date not recorded')).toBe('25 Nov 2026');
    expect(formatDate).toHaveBeenCalledWith('2026-11-25');
  });
});
