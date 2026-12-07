import { api, getAdminPin } from './client';

/** Every /api/admin/* route is gated by the X-Admin-PIN header, not a user
 * JWT, so it always goes through this instead of the normal api() helper. */
export async function adminApi<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const pin = await getAdminPin();
  return api<T>(path, { ...opts, auth: false, headers: { 'x-admin-pin': pin || '' } } as any);
}
