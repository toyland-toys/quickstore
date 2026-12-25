import { useSyncExternalStore } from 'react';

/** The last /me response, kept by src/api/client.ts so any screen can read the
 *  person's role and the shop's currency without fetching them again. */
let current: any = null;
const listeners = new Set<() => void>();

export function setSession(me: any) {
  current = me;
  listeners.forEach(l => l());
}

export function useSession(): any {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => current,
    () => current,
  );
}

export type Role = 'owner' | 'manager' | 'staff';
export function useRole(): Role {
  return useSession()?.role || 'owner';
}

const SYMBOLS: Record<string, string> = {
  INR: '₹', USD: '$', EUR: '€', GBP: '£', JPY: '¥', NGN: '₦', BDT: '৳', PHP: '₱', AUD: 'A$', CAD: 'C$', SGD: 'S$',
};

export function currencySymbol(currency?: string): string {
  const code = (currency || current?.shop?.currency || 'INR').toUpperCase();
  return SYMBOLS[code] || `${code} `;
}

/** ₹1,25,000 for rupees, $125,000 elsewhere; paise only when there are any. */
export function money(amount: number, currency?: string): string {
  const code = (currency || current?.shop?.currency || 'INR').toUpperCase();
  const value = Math.round((Number(amount) || 0) * 100) / 100;
  const text = Math.abs(value).toLocaleString(code === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2,
  });
  return `${value < 0 ? '-' : ''}${currencySymbol(code)}${text}`;
}
