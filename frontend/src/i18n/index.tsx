import React, { createContext, useContext, useSyncExternalStore } from 'react';
import { TextProps } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/src/api/client';
import { AppText } from '@/src/components/AppText';
import hi from './hi.json';

/**
 * Translation by English text: screens are written in English and this looks
 * each piece up, so a screen needs no keys and anything not yet translated
 * simply shows in English. The list of labels is backend/labels/app.json, and
 * translations are uploaded in Admin > Languages (see translations/README.md). {0}, {1} in an entry stand for whatever is there, so
 * "12 orders" uses the entry "{0} orders".
 *
 * Mark text that a person typed (a product, a buyer's name) with `raw`, so a
 * product called "Orders" is never translated.
 */
export type Language = string; // "en", "hi", or a code added in Admin > Languages
export type LanguageOption = { code: Language; name: string; version: string };
type Words = Record<string, string>;

// Hindi ships with the app; other languages are downloaded and kept on the device.
const DICTIONARIES: Record<Language, Words> = { hi };
export const BUILT_IN: LanguageOption[] = [
  { code: 'en', name: 'English', version: 'built-in' },
  { code: 'hi', name: 'हिन्दी', version: 'built-in' },
];

const KEY = 'qs_language';
const WORDS_KEY = 'qs_language_words';
let language: Language = 'en';
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function apply(next: Language, words?: Words) {
  if (words) { DICTIONARIES[next] = next === 'hi' ? { ...hi, ...words } : words; delete patterns[next]; }
  language = next;
  seen = new Map();
  listeners.forEach(l => l());
}

/** The languages switched on by the NowSell team. */
export const fetchLanguages = () => api<LanguageOption[]>('/languages', { auth: false });

async function download(code: Language) {
  const r: any = await api(`/languages/${encodeURIComponent(code)}`, { auth: false });
  await AsyncStorage.setItem(WORDS_KEY, JSON.stringify({ code, version: r.version, strings: r.strings })).catch(() => {});
  return r.strings as Words;
}

const saved = async () => {
  try { return JSON.parse((await AsyncStorage.getItem(WORDS_KEY)) || 'null'); } catch { return null; }
};

/** Shows the saved language straight away, then checks for newer translations. */
export async function loadLanguage() {
  try {
    const code = await AsyncStorage.getItem(KEY);
    if (!code || code === 'en') return;
    const kept = await saved();
    if (kept?.code === code) apply(code, kept.strings);
    else if (DICTIONARIES[code]) apply(code);
    refresh(code, kept?.code === code ? kept.version : 'built-in').catch(() => {});
  } catch {}
}

async function refresh(code: Language, version: string) {
  const live = (await fetchLanguages()).find(l => l.code === code);
  if (!live || (live.version === version && DICTIONARIES[code])) return;
  const words = await download(code);
  if (language === code || !DICTIONARIES[code]) apply(code, words);
}

export async function setLanguage(next: LanguageOption) {
  if (next.version === 'built-in') apply(next.code);
  else apply(next.code, await download(next.code)); // fails, and changes nothing, when offline
  try { await AsyncStorage.setItem(KEY, next.code); } catch {}
}

export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, () => language, () => language);
}

type Pattern = { match: RegExp; to: string };
const patterns: Partial<Record<Language, Pattern[]>> = {};
let seen = new Map<string, string | null>();

/** Entries with {0} in them, longest wording first so the most specific wins. */
function patternsFor(code: Language): Pattern[] {
  return (patterns[code] ||= Object.entries(DICTIONARIES[code] || {})
    .filter(([key]) => /\{\d\}/.test(key))
    .sort(([a], [b]) => b.replace(/\{\d\}/g, '').length - a.replace(/\{\d\}/g, '').length)
    .map(([key, to]) => ({
      match: new RegExp(`^${key.split(/\{\d\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`, 's'), to,
    })));
}

function lookup(key: string): string | null {
  const exact = DICTIONARIES[language]?.[key];
  if (exact) return exact;
  for (const { match, to } of patternsFor(language)) {
    const found = match.exec(key);
    if (found) return to.replace(/\{(\d)\}/g, (_, i) => found[+i + 1]);
  }
  return null;
}

export function t(text: string): string {
  if (!DICTIONARIES[language]) return text;
  const key = text.trim();
  if (!key) return text;
  if (!seen.has(key)) {
    if (seen.size > 3000) seen = new Map();
    seen.set(key, lookup(key));
  }
  const found = seen.get(key);
  return found ? text.replace(key, () => found) : text;
}

/** The admin panel stays in English whatever language the seller app uses. */
const EnglishOnly = createContext(false);
export const English = ({ children }: { children: React.ReactNode }) => <EnglishOnly.Provider value>{children}</EnglishOnly.Provider>;

export function useT(): (text: string) => string {
  useLanguage();
  return useContext(EnglishOnly) ? (text) => text : t;
}

/** Drop-in for React Native's Text. Pieces such as {count} orders are joined
 *  first, so a sentence is looked up whole. */
export function Text({ raw, children, ...rest }: TextProps & { raw?: boolean }) {
  const translate = useT();
  let shown = children;
  if (!raw) {
    const parts = React.Children.toArray(children);
    if (parts.every(p => typeof p === 'string' || typeof p === 'number')) shown = translate(parts.join(''));
    else shown = React.Children.map(children, c => (typeof c === 'string' ? translate(c) : c));
  }
  return <AppText {...rest}>{shown}</AppText>;
}
