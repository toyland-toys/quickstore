import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The last reply to each GET, so a screen opened again shows what it had while
 * it checks for changes, instead of an empty page. Every screen still asks the
 * server each time; this only decides what is on screen meanwhile.
 *
 * Kept in memory. The catalog and the seller's own details are also kept on the
 * device, for a quick start. Orders and other buyer details never are.
 */
export const CATALOG_PATH = '/products?limit=30&offset=0';
const KEPT = new Set([CATALOG_PATH, '/groups', '/me', '/product-types']);
const KEY = 'qs_cache';
const MAX_ENTRIES = 80;

const entries = new Map<string, any>();
let epoch = 0;
let keeping = true;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Taken before a request, so a reply that lands after signing out is dropped. */
export const cacheEpoch = () => epoch;

export function remember(path: string, data: any, at: number) {
  if (at !== epoch) return;
  entries.delete(path);
  entries.set(path, data);
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
  if (!keeping || !KEPT.has(path)) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    const kept = Object.fromEntries([...entries].filter(([k]) => KEPT.has(k)));
    AsyncStorage.setItem(KEY, JSON.stringify(kept)).catch(() => {});
  }, 500);
}

export const peek = <T = any>(path: string): T | undefined => entries.get(path);

/** One row out of any list already loaded, to show while its page loads. */
export function peekItem(listPath: string, id?: string): any {
  for (const [path, data] of entries) {
    if (!path.startsWith(listPath) || !Array.isArray(data?.items)) continue;
    const found = data.items.find((x: any) => x.id === id);
    if (found) return found;
  }
  return undefined;
}

/** On sign-out (everything), or for the admin panel alone. */
export function clearCache(prefix = '') {
  epoch++;
  for (const path of [...entries.keys()]) if (path.startsWith(prefix)) entries.delete(path);
  if (prefix) return;
  clearTimeout(timer);
  AsyncStorage.removeItem(KEY).catch(() => {});
}

/** Off while an admin works in someone else's shop, so the next start of the
 *  app doesn't show that shop as their own. */
export function keepOnDevice(on: boolean) { keeping = on; }

export async function loadCache() {
  try {
    const kept = JSON.parse((await AsyncStorage.getItem(KEY)) || '{}');
    for (const path of Object.keys(kept)) if (KEPT.has(path) && !entries.has(path)) entries.set(path, kept[path]);
  } catch {}
}
