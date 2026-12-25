import { useSyncExternalStore } from 'react';
import { api, clearAdmin, getAdminPin, getAdminToken, setAdminPin, setAdminToken } from './client';

export type AdminWho = { name: string; role: 'owner' | 'admin' | 'support' };

let who: AdminWho | null = null;
const listeners = new Set<() => void>();
function setWho(next: AdminWho | null) { who = next; listeners.forEach(l => l()); }

/** Who is signed in to the admin panel. The server enforces what they may do;
 *  screens use this only to leave out what they can't. */
export function useAdmin(): AdminWho | null {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => who, () => who);
}

export async function adminSignIn(name: string, pin: string) {
  const r: any = await api('/admin/login', { method: 'POST', auth: false, body: { name: name.trim() || null, pin } });
  await clearAdmin();
  if (r.token) await setAdminToken(r.token);
  else await setAdminPin(pin);
  setWho({ name: r.name, role: r.role });
}

export async function adminSignOut() {
  await clearAdmin();
  setWho(null);
}

/** Every /api/admin/* route takes the owner's PIN or a person's admin token,
 *  not a seller's sign-in, so it goes through this instead of api(). */
export async function adminApi<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const token = await getAdminToken();
  const headers: Record<string, string> = token ? { 'x-admin-token': token } : { 'x-admin-pin': (await getAdminPin()) || '' };
  try {
    return await api<T>(path, { ...opts, auth: false, headers } as any);
  } catch (e: any) {
    if (e.status === 401) await adminSignOut(); // admin.tsx then shows the login form
    throw e;
  }
}
