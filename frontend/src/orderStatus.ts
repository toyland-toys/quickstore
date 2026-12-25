export const ORDER_COLORS: Record<string, { bg: string; fg: string }> = {
  Pending: { bg: '#FBEFD0', fg: '#8A5F0A' },
  Accepted: { bg: '#E2EAF7', fg: '#2D4F8E' },
  Shipped: { bg: '#ECE3F4', fg: '#6A3589' },
  Delivered: { bg: '#E0EFE7', fg: '#317159' },
  Cancelled: { bg: '#F2DCDC', fg: '#A33C3C' },
};

/** The step that normally comes next, and what its button says. */
export const NEXT_STEP: Record<string, { status: string; label: string }> = {
  Pending: { status: 'Accepted', label: 'Accept order' },
  Accepted: { status: 'Shipped', label: 'Mark shipped' },
  Shipped: { status: 'Delivered', label: 'Mark delivered' },
};

export const PAYMENT_LABEL: Record<string, string> = { unpaid: 'Not paid', claimed: 'Buyer says paid', paid: 'Paid' };

export const optionsText = (o?: Record<string, string>) => Object.entries(o || {}).map(([k, v]) => `${k}: ${v}`).join(', ');
