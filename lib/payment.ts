export type PaymentMethod = 'cash' | 'qris';

export const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'qris'];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  qris: 'QRIS',
};

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return value === 'cash' || value === 'qris';
}

export function paymentMethodLabel(value: string | null | undefined): string | null {
  return isPaymentMethod(value) ? PAYMENT_METHOD_LABELS[value] : null;
}
