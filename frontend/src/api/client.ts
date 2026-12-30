import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BACKEND_URL } from '../config';
import { setSession } from '../session';
import { cacheEpoch, clearCache, keepOnDevice, remember } from './cache';

const KEY = 'qs_token';
const USER_KEY = 'qs_user';
const PIN_KEY = 'qs_app_pin';
const BIOMETRIC_KEY = 'qs_biometrics';
const ADMIN_PIN_KEY = 'qs_admin_pin';
const ADMIN_TOKEN_KEY = 'qs_admin_token';

const safeStore = {
  async get(key: string) {
    if (Platform.OS === 'web') return AsyncStorage.getItem(key);
    return SecureStore.getItemAsync(key);
  },
  async set(key: string, value: string) {
    if (Platform.OS === 'web') return AsyncStorage.setItem(key, value);
    return SecureStore.setItemAsync(key, value);
  },
  async del(key: string) {
    if (Platform.OS === 'web') return AsyncStorage.removeItem(key);
    return SecureStore.deleteItemAsync(key);
  },
};

// Resolved in src/config.ts: runtime override, then build-time env var, then the
// current origin on web, then the Expo dev host. '' means "this origin".
const BASE = BACKEND_URL;

// The API gives images as paths on its own server. A browser completes them; a
// phone needs the full address. Taken off again when saving, so the database
// never holds one server's address.
const IMAGE_PATH = '"/api/images?key=';
const IMAGE_URL = `"${BASE}/api/images?key=`;
const forApp = (json: string) => (Platform.OS === 'web' ? json : json.split(IMAGE_PATH).join(IMAGE_URL));
const forServer = (json: string) => (Platform.OS === 'web' ? json : json.split(IMAGE_URL).join(IMAGE_PATH));

let tokenCache: string | null = null;
let adminPinCache: string | null = null;
let shopToken: string | null = null;

/**
 * An admin filling in a prepared shop uses the seller screens with that shop's
 * token. It is held in memory only: their own sign-in stays saved underneath,
 * and is back when they finish (null) or restart the app.
 */
export function workInShop(token: string | null) {
  clearCache();
  setSession(null);
  shopToken = token;
  keepOnDevice(!token);
}

export async function loadToken() {
  if (shopToken) return shopToken;
  if (tokenCache) return tokenCache;
  tokenCache = (await safeStore.get(KEY)) || null;
  return tokenCache;
}

// The app PIN is also kept on the phone, so unlocking doesn't wait for the
// server. It sits in the phone's encrypted store next to the sign-in token, and
// never leaves this device. A browser has no such store, so there the server
// checks it.
const KEEPS_PIN = Platform.OS !== 'web';

export async function rememberPin(pin: string) {
  if (!KEEPS_PIN) return;
  try {
    await SecureStore.setItemAsync(PIN_KEY, pin, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  } catch {}
}
export async function forgetPin() {
  if (!KEEPS_PIN) return;
  await SecureStore.deleteItemAsync(PIN_KEY).catch(() => {});
  await SecureStore.deleteItemAsync(BIOMETRIC_KEY).catch(() => {});
}
/** Null when no PIN is kept here: ask the server then. */
export async function keptPin(): Promise<string | null> {
  if (!KEEPS_PIN) return null;
  try { return await SecureStore.getItemAsync(PIN_KEY); } catch { return null; }
}

/** Fingerprint or face unlock: "on", "no" once declined, or null if never asked. */
export async function getBiometricChoice(): Promise<string | null> {
  if (!KEEPS_PIN) return null;
  try { return await SecureStore.getItemAsync(BIOMETRIC_KEY); } catch { return null; }
}
export async function setBiometricChoice(choice: 'on' | 'no') {
  if (KEEPS_PIN) await SecureStore.setItemAsync(BIOMETRIC_KEY, choice).catch(() => {});
}

/** `samePerson` is for a fresh token for the account already signed in here. */
export async function setToken(t: string, samePerson = false) {
  shopToken = null;
  keepOnDevice(true);
  if (!samePerson) {
    clearCache();
    await forgetPin();
  }
  tokenCache = t;
  await safeStore.set(KEY, t);
}

export async function clearToken() {
  if (shopToken) { workInShop(null); return; }
  clearCache();
  await forgetPin();
  tokenCache = null;
  setSession(null);
  await safeStore.del(KEY);
  await safeStore.del(USER_KEY);
}

/** Someone with their own admin login has a token; the owner has the PIN. */
export async function setAdminToken(token: string | null) {
  if (token) await safeStore.set(ADMIN_TOKEN_KEY, token);
  else await safeStore.del(ADMIN_TOKEN_KEY);
}
export const getAdminToken = () => safeStore.get(ADMIN_TOKEN_KEY);

export async function clearAdmin() {
  clearCache('/admin');
  adminPinCache = null;
  await safeStore.del(ADMIN_PIN_KEY);
  await safeStore.del(ADMIN_TOKEN_KEY);
}

export async function setAdminPin(p: string) {
  adminPinCache = p;
  await safeStore.set(ADMIN_PIN_KEY, p);
}
export async function getAdminPin() {
  if (adminPinCache) return adminPinCache;
  adminPinCache = (await safeStore.get(ADMIN_PIN_KEY)) || null;
  return adminPinCache;
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

type ApiOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: any;
  auth?: boolean;
  headers?: Record<string, string>;
};

export async function api<T = any>(path: string, opts: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(opts.headers || {}),
  };
  if (opts.auth !== false) {
    const t = await loadToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  const at = cacheEpoch();
  const res = await fetch(`${BASE}/api${path}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? forServer(JSON.stringify(opts.body)) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(forApp(text)) : null;
  } catch {
    json = { detail: text };
  }
  if (!res.ok) {
    const msg = json?.detail || `Request failed (${res.status})`;
    throw new ApiError(typeof msg === 'string' ? msg : JSON.stringify(msg), res.status);
  }
  if (path === '/me' && json?.id) setSession(json);
  if (!opts.method || opts.method === 'GET') remember(path, json, at);
  return json as T;
}

/**
 * PUT an image to a presigned upload URL from POST /api/uploads/presign.
 *
 * Storage-agnostic: that URL points at whatever object store the backend is
 * configured with (S3, B2, R2, MinIO, Spaces), or back at the backend's own
 * /api/uploads/direct endpoint when it stores files on local disk. This client
 * does not need to know which.
 */
export async function uploadImage(uploadUrl: string, uri: string, contentType: string) {
  const resp = await fetch(uri);
  const blob = await resp.blob();
  // A local-storage backend with no BACKEND_PUBLIC_URL configured returns a
  // root-relative upload URL. Browsers resolve that against the current origin,
  // but React Native's fetch requires an absolute URL, so resolve it here.
  const target = uploadUrl.startsWith('/') ? `${BASE}${uploadUrl}` : uploadUrl;
  const put = await fetch(target, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!put.ok) {
    const t = await put.text();
    throw new Error(`Upload failed (${put.status}): ${t.slice(0, 120)}`);
  }
}

/** @deprecated Storage is no longer Backblaze-specific — use uploadImage. */
export const uploadToB2 = uploadImage;
