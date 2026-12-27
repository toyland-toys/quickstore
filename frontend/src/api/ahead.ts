import { api } from './client';
import { cacheEpoch } from './cache';

/** Everything the home screen shows, in one go. */
export const HOME = {
  me: '/me',
  recent: '/orders?limit=3',
  pending: '/orders?status=Pending&limit=1',
  low: `/products?status=${encodeURIComponent('Limited stock')}&limit=1`,
  out: `/products?status=${encodeURIComponent('Out of stock')}&limit=1`,
  notes: '/notifications',
};
type HomeData = Record<keyof typeof HOME, any>;

async function fetchHome(): Promise<HomeData> {
  const names = Object.keys(HOME) as (keyof typeof HOME)[];
  const replies = await Promise.all(names.map(n => api(HOME[n])));
  return Object.fromEntries(names.map((n, i) => [n, replies[i]])) as HomeData;
}

let early: { data: Promise<HomeData>; at: number; epoch: number } | null = null;

/** Starts loading home while the person is still typing their PIN. */
export function startHome(): Promise<HomeData> {
  const data = fetchHome();
  early = { data, at: Date.now(), epoch: cacheEpoch() };
  data.catch(() => { early = null; });
  return data;
}

/** The home data: what startHome() has under way, once, or a new request. */
export function loadHome(): Promise<HomeData> {
  const started = early;
  early = null;
  return started && started.epoch === cacheEpoch() && Date.now() - started.at < 15_000 ? started.data : fetchHome();
}
