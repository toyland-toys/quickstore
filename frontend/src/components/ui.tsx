import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode, setThemeChoice, useThemeChoice } from '@/src/theme';
import { Text, useT } from '@/src/i18n';

/** Pieces shared by the screens that list and edit things. */

export function Screen({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  useThemeMode();
  const router = useRouter();
  return (
    <SafeAreaView style={ui.safe} edges={['top', 'bottom']}>
      <View style={ui.header}>
        <Pressable testID="screen-back" accessibilityLabel="Back" hitSlop={8} onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={ui.title}>{title}</Text>
        <View style={{ minWidth: 26, alignItems: 'flex-end' }}>{right}</View>
      </View>
      {children}
    </SafeAreaView>
  );
}

export function SearchBar({ value, onChange, placeholder, testID }: { value: string; onChange: (v: string) => void; placeholder: string; testID?: string }) {
  useThemeMode();
  const t = useT();
  return (
    <View style={ui.search}>
      <Ionicons name="search" size={18} color={theme.color.onSurfaceMuted} />
      <TextInput
        testID={testID} value={value} onChangeText={onChange} placeholder={t(placeholder)} placeholderTextColor="#A0A09D"
        autoCapitalize="none" autoCorrect={false} returnKeyType="search" style={ui.searchInput}
      />
      {value ? (
        <Pressable accessibilityLabel="Clear search" hitSlop={8} onPress={() => onChange('')}>
          <Ionicons name="close-circle" size={18} color={theme.color.onSurfaceMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function Chips<T extends string>({ options, value, onChange, testID }: {
  options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void; testID?: string;
}) {
  useThemeMode();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
      {options.map(o => (
        <Pressable key={o.value} testID={testID && `${testID}-${o.value || 'all'}`} onPress={() => onChange(o.value)} style={[ui.chip, value === o.value && ui.chipActive]}>
          <Text style={[ui.chipText, value === o.value && { color: theme.color.onBrand }]}>{o.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

export function MenuRow({ icon, title, sub, onPress, testID, right }: {
  icon: React.ComponentProps<typeof Ionicons>['name']; title: string; sub?: string; onPress: () => void; testID?: string; right?: React.ReactNode;
}) {
  useThemeMode();
  return (
    <Pressable testID={testID} onPress={onPress} style={[ui.card, ui.menu]}>
      <Ionicons name={icon} size={22} color={theme.color.brand} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={ui.cardTitle}>{title}</Text>
        {sub ? <Text style={ui.sub}>{sub}</Text> : null}
      </View>
      {right}
      <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
    </Pressable>
  );
}

type Page = { total: number; items: any[] };

/** Loads a list 30 at a time. `path` already has its filters; a reply that
 *  arrives after the filters changed is dropped. */
export function usePagedList(path: string, fetcher: (path: string) => Promise<any>) {
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [extra, setExtra] = useState<any>(null);
  const run = useRef(0);
  const busy = useRef(false);

  const at = useCallback((offset: number): Promise<Page> =>
    fetcher(`${path}${path.includes('?') ? '&' : '?'}limit=30&offset=${offset}`), [path, fetcher]);

  const reload = useCallback(async () => {
    const mine = ++run.current;
    setLoading(true);
    try {
      const r = await at(0);
      if (mine !== run.current) return;
      setItems(r.items); setTotal(r.total); setExtra(r); setError(null);
    } catch (e: any) {
      if (mine === run.current) setError(e.message);
    } finally { if (mine === run.current) setLoading(false); }
  }, [at]);

  // A short wait, so typing in a search box doesn't send a request per letter.
  useFocusEffect(useCallback(() => {
    const timer = setTimeout(reload, 200);
    return () => clearTimeout(timer);
  }, [reload]));

  const more = async () => {
    if (busy.current || loading || items.length >= total) return;
    busy.current = true;
    const mine = run.current;
    try {
      const r = await at(items.length);
      if (mine === run.current) setItems(cur => [...cur, ...r.items.filter(i => !cur.some(c => c.id === i.id))]);
    } catch {} finally { busy.current = false; }
  };
  return { items, total, loading, error, extra, reload, more, setItems };
}

export function PagedList({ list, renderItem, empty, header, noun }: {
  list: ReturnType<typeof usePagedList>; renderItem: (item: any) => React.ReactElement; empty: string;
  header?: React.ReactElement | null; noun: string;
}) {
  useThemeMode();
  const first = list.loading && list.items.length === 0;
  return (
    <FlatList
      data={list.items} keyExtractor={i => i.id} renderItem={({ item }) => renderItem(item)}
      contentContainerStyle={{ padding: 16, paddingBottom: 100 }} keyboardShouldPersistTaps="handled"
      onEndReachedThreshold={0.4} onEndReached={list.more}
      ListHeaderComponent={<>{header}{first || list.error ? null : <Text style={ui.count}>{list.total} {noun}{list.total === 1 ? '' : 's'}</Text>}</>}
      ListEmptyComponent={first ? <ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} /> : (
        <View style={{ alignItems: 'center', padding: 24, gap: 12 }}>
          <Text style={[ui.sub, { textAlign: 'center', fontSize: 14 }]}>{list.error || empty}</Text>
          {list.error ? <Pressable onPress={list.reload}><Text style={ui.link}>Try again</Text></Pressable> : null}
        </View>
      )}
      ListFooterComponent={list.items.length > 0 && list.items.length < list.total ? <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 16 }} /> : null}
    />
  );
}

export const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export const ui = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  body: { padding: 20, paddingBottom: 60 },
  section: { fontSize: 15, fontWeight: '700', marginTop: 24, marginBottom: 10 },
  label: { fontSize: 12, color: theme.color.onSurfaceMuted, fontWeight: '600', marginBottom: 8 },
  sub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2, lineHeight: 17 },
  count: { color: theme.color.onSurfaceMuted, fontSize: 12, marginBottom: 10 },
  link: { color: theme.color.brand, fontWeight: '700' },
  card: { backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 16, marginBottom: 10, borderWidth: 1, borderColor: theme.color.border },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  menu: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  search: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.color.surfaceSecondary, paddingHorizontal: 12, height: 44, borderRadius: 12, borderWidth: 1, borderColor: theme.color.border },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, color: theme.color.onSurface },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 999, backgroundColor: theme.color.surfaceTertiary, alignItems: 'center', justifyContent: 'center' },
  chipActive: { backgroundColor: theme.color.brand },
  chipText: { color: theme.color.onSurface, fontSize: 13, fontWeight: '600' },
  btn: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, backgroundColor: theme.color.brandTertiary },
  btnText: { color: theme.color.brand, fontWeight: '700' },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillText: { fontSize: 11, fontWeight: '700' },
}));

/** The sun and moon button: switches between light and dark. "System default"
 *  is in Settings. */
export function ThemeButton({ style }: { style?: object }) {
  const dark = useThemeMode() === 'dark';
  return (
    <Pressable testID="theme-toggle" accessibilityRole="button" accessibilityLabel={dark ? 'Switch to light mode' : 'Switch to dark mode'} hitSlop={8} style={style} onPress={() => setThemeChoice(dark ? 'light' : 'dark')}>
      <Ionicons name={dark ? 'sunny-outline' : 'moon-outline'} size={22} color={theme.color.onSurface} />
    </Pressable>
  );
}

const THEMES = [
  { value: 'system', label: 'System default', icon: 'phone-portrait-outline' },
  { value: 'light', label: 'Light', icon: 'sunny-outline' },
  { value: 'dark', label: 'Dark', icon: 'moon-outline' },
] as const;

export function ThemePicker() {
  useThemeMode();
  const current = useThemeChoice();
  return (
    <View style={ui.card}>
      <Text style={ui.cardTitle}>App theme</Text>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        {THEMES.map(o => {
          const on = current === o.value;
          return (
            <Pressable
              key={o.value} testID={`theme-${o.value}`} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setThemeChoice(o.value)}
              style={{ flex: 1, minHeight: 72, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 6, borderRadius: 12, borderWidth: on ? 2 : 1, borderColor: on ? theme.color.brand : theme.color.border }}
            >
              <Ionicons name={o.icon} size={22} color={on ? theme.color.brand : theme.color.onSurfaceMuted} />
              <Text style={{ fontSize: 12, fontWeight: '600', textAlign: 'center', color: on ? theme.color.brand : theme.color.onSurfaceMuted }}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={[ui.sub, { marginTop: 10 }]}>Only for this app on this device. Your shop page has its own theme in Store.</Text>
    </View>
  );
}
