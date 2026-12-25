import { theme } from '@/src/theme';

export const ORDER_COLORS: Record<string, { bg: string; fg: string }> = {
  get Pending() { return theme.color.amber; },
  get Accepted() { return theme.color.blue; },
  get Shipped() { return theme.color.purple; },
  get Delivered() { return theme.color.green; },
  get Cancelled() { return theme.color.red; },
};

/** The step that normally comes next, and what its button says. */
export const NEXT_STEP: Record<string, { status: string; label: string }> = {
  Pending: { status: 'Accepted', label: 'Accept order' },
  Accepted: { status: 'Shipped', label: 'Mark shipped' },
  Shipped: { status: 'Delivered', label: 'Mark delivered' },
};

export const PAYMENT_LABEL: Record<string, string> = { unpaid: 'Not paid', claimed: 'Buyer says paid', paid: 'Paid' };

export const optionsText = (o?: Record<string, string>) => Object.entries(o || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
