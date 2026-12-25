import { useSyncExternalStore } from 'react';
import { Appearance, Platform, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Light and dark mode. `theme.color` always answers with the current mode's
 * colours, and stylesheets are made with themed(() => ({...})) instead of
 * StyleSheet.create so they follow it. A component that uses either one calls
 * useThemeMode() so it redraws when the mode changes.
 */
type Tone = { bg: string; fg: string; line: string };
type Palette = typeof LIGHT;

const LIGHT = {
  surface: '#F9F9F8',
  surfaceSecondary: '#FFFFFF',
  surfaceTertiary: '#F2F2F0',
  surfaceInverse: '#1A1A1A',
  onSurface: '#1A1A1A',
  onSurfaceMuted: '#4A4A4A',
  onSurfaceInverse: '#FFFFFF',
  brand: '#C25B4E',
  brandSecondary: '#E8A29A',
  brandTertiary: '#F7EBEA',
  onBrand: '#FFFFFF',
  success: '#317159',
  warning: '#B27C12',
  error: '#B94A4A',
  border: '#E5E5E3',
  borderStrong: '#D1D1CE',
  divider: '#E5E5E3',
  inactive: '#6F6F6C',
  // Labels and notices: background, text on it, and outline.
  green: { bg: '#E0EFE7', fg: '#317159', line: '#BFDDCD' } as Tone,
  amber: { bg: '#FBEFD0', fg: '#8A5F0A', line: '#EBD9A6' } as Tone,
  red: { bg: '#F4DCDA', fg: '#A3302A', line: '#E3B6B0' } as Tone,
  blue: { bg: '#E2EAF7', fg: '#2D4F8E', line: '#C3D2EC' } as Tone,
  purple: { bg: '#ECE3F4', fg: '#6A3589', line: '#D7C5E6' } as Tone,
  whatsapp: { bg: '#E0F4E6', fg: '#12703C', line: '#A9DFBD' } as Tone,
  grey: { bg: '#EEEEEE', fg: '#444444', line: '#DDDDDD' } as Tone,
};

const DARK: Palette = {
  surface: '#121212',
  surfaceSecondary: '#1E1E1D',
  surfaceTertiary: '#2B2B29',
  surfaceInverse: '#EDEDEA',
  onSurface: '#EDEDEA',
  onSurfaceMuted: '#B3B3AF',
  onSurfaceInverse: '#1A1A1A',
  brand: '#EB9286',
  brandSecondary: '#7A4038',
  brandTertiary: '#3A2623',
  onBrand: '#2B0E09',
  success: '#7CCBA6',
  warning: '#E6B95C',
  error: '#F2938C',
  border: '#343431',
  borderStrong: '#4A4A46',
  divider: '#343431',
  inactive: '#8E8E8A',
  green: { bg: '#1C3529', fg: '#8FD8B4', line: '#2D5542' },
  amber: { bg: '#3B2F12', fg: '#EFC873', line: '#5E4B1D' },
  red: { bg: '#442321', fg: '#F6A9A3', line: '#6B3733' },
  blue: { bg: '#1F2D47', fg: '#A9C3F2', line: '#33486E' },
  purple: { bg: '#36264A', fg: '#D3B5EE', line: '#553D70' },
  whatsapp: { bg: '#163723', fg: '#84DDA5', line: '#25593A' },
  grey: { bg: '#333330', fg: '#D0D0CC', line: '#4A4A46' },
};

// ---------- The mode ----------
export type Mode = 'light' | 'dark';
export type ThemeChoice = 'system' | Mode;

const KEY = 'qs_theme';
let choice: ThemeChoice = 'system';
let mode: Mode = 'light';
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function apply(next: ThemeChoice) {
  choice = next;
  // Native dialogs and the keyboard follow this; null hands it back to the phone.
  if (Platform.OS !== 'web') Appearance.setColorScheme(next === 'system' ? null : next);
  mode = next === 'system' ? (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light') : next;
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    document.documentElement.style.colorScheme = mode; // scrollbars and browser controls
    document.body.style.backgroundColor = PALETTES[mode].surface;
  }
  listeners.forEach(l => l());
}
const PALETTES: Record<Mode, Palette> = { light: LIGHT, dark: DARK };

export async function loadTheme() {
  let saved: string | null = null;
  try { saved = await AsyncStorage.getItem(KEY); } catch {}
  apply(saved === 'light' || saved === 'dark' ? saved : 'system');
  Appearance.addChangeListener(() => { if (choice === 'system') apply('system'); });
}

export async function setThemeChoice(next: ThemeChoice) {
  if (next !== choice) apply(next);
  try { await AsyncStorage.setItem(KEY, next); } catch {}
}

export const useThemeMode = (): Mode => useSyncExternalStore(subscribe, () => mode, () => mode);
export const useThemeChoice = (): ThemeChoice => useSyncExternalStore(subscribe, () => choice, () => choice);

/** A stylesheet per mode, made the first time it's needed. */
export function themed<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(make: () => T & StyleSheet.NamedStyles<any>): T {
  const made: Partial<Record<Mode, T>> = {};
  return new Proxy({} as T, {
    get: (_, name) => (made[mode] ||= StyleSheet.create(make()) as T)[name as keyof T],
  });
}

const rest = {
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  radius: { sm: 6, md: 12, lg: 20, pill: 999 },
  font: { sm: 12, base: 14, lg: 16, xl: 20, xxl: 24 },
};
export const theme = { get color(): Palette { return PALETTES[mode]; }, ...rest };
/** For showing a buyer's view, which doesn't follow the seller's own setting. */
export const lightTheme = { color: LIGHT, ...rest };

// ---------- Product status ----------
const statusColors = (color: () => Palette): Record<string, Tone> => ({
  get 'Available'() { return color().green; },
  get 'Limited stock'() { return color().amber; },
  get 'Will be available shortly'() { return color().blue; },
  get 'Out of stock'() { return color().red; },
});
export const STATUS_COLORS = statusColors(() => theme.color);
export const LIGHT_STATUS_COLORS = statusColors(() => LIGHT);

export const STATUS_OPTIONS = ['Available', 'Limited stock', 'Will be available shortly', 'Out of stock'];

export const BRAND_COLORS = ['#C25B4E', '#1A1A1A', '#317159', '#B27C12', '#4A4A4A', '#2D4F8E', '#7A3E9D', '#D2691E'];
