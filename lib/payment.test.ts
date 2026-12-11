import { describe, expect, it } from 'vitest';
import { isPaymentMethod, paymentMethodLabel } from './payment';

describe('payment method helpers', () => {
  it('mengenali cash dan qris', () => {
    expect(isPaymentMethod('cash')).toBe(true);
    expect(isPaymentMethod('qris')).toBe(true);
    expect(isPaymentMethod('transfer')).toBe(false);
    expect(isPaymentMethod(null)).toBe(false);
  });

  it('memberi label tampilan', () => {
    expect(paymentMethodLabel('cash')).toBe('Cash');
    expect(paymentMethodLabel('qris')).toBe('QRIS');
    expect(paymentMethodLabel(null)).toBeNull();
  });
});
