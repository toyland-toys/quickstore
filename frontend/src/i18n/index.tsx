import React, { createContext, useContext, useSyncExternalStore } from 'react';
import { Text as RNText, TextProps } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { hi } from './hi';

/**
 * Translation by English text: screens are written in English and this looks
 * each piece up, so a screen needs no keys and anything not yet translated
 * simply shows in English. {0}, {1} in an entry stand for whatever is there, so
 * "12 orders" uses the entry "{0} orders".
 *
 * Mark text that a person typed (a product, a buyer's name) with `raw`, so a
 * product called "Orders" is never translated.
 */
export type Language = 'en' | 'hi';
export const LANGUAGES: { code: Language; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'हिन्दी' },
];
const DICTIONARIES: Record<Language, Record<string, string> | null> = { en: null, hi };

const KEY = 'qs_language';
let language: Language = 'en';
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function apply(next: Language) {
  language = next;
  seen = new Map();
  listeners.forEach(l => l());
}

export async function loadLanguage() {
  try {
    const saved = await AsyncStorage.getItem(KEY);
    if (saved && saved in DICTIONARIES) apply(saved as Language);
  } catch {}
}

export async function setLanguage(next: Language) {
  apply(next);
  try { await AsyncStorage.setItem(KEY, next); } catch {}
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
  return <RNText {...rest}>{shown}</RNText>;
}
