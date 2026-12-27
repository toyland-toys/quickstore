import React, { useCallback, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable, ActivityIndicator, Dimensions } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
// The buyer's view keeps the shop's own theme, whatever mode this app is in.
import { lightTheme as theme, LIGHT_STATUS_COLORS as STATUS_COLORS } from '@/src/theme';
import { api } from '@/src/api/client';
import { peek } from '@/src/api/cache';
import { thumb } from '@/src/utils/thumb';
import { money } from '@/src/session';
import { publicShopOriginDisplay } from '@/src/config';

const W = Dimensions.get('window').width;

export default function StorefrontPreview() {
  const router = useRouter();
  const [data, setData] = useState<any>(() => peek(`/storefront/${peek('/me')?.handle}`) || null);
  const [loading, setLoading] = useState(() => !data);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const me: any = await api('/me');
      if (!me.handle) { setLoading(false); return; }
      const r: any = await api(`/storefront/${me.handle}`, { auth: false });
      setData(r);
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (loading) return <SafeAreaView style={styles.safe}><ActivityIndicator color={theme.color.brand} style={{ marginTop: 60 }} /></SafeAreaView>;
  if (!data) return <SafeAreaView style={styles.safe}><Text style={{ padding: 24, textAlign: 'center' }}>Claim a handle first to see your storefront.</Text></SafeAreaView>;

  const shop = data.seller.shop || {};
  const brand = shop.bg_color || theme.color.brand;
  const isDark = shop.theme === 'dark';
  const dark = { bg: '#141414', surface: '#1E1E1E', ink: '#F2F2F0', mute: '#A0A09D' };
  const products = groupFilter ? data.products.filter((p: any) => p.group_id === groupFilter) : data.products;

  return (
    <SafeAreaView style={[styles.safe, isDark && { backgroundColor: dark.bg }]} edges={['top', 'bottom']}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View style={styles.topBar}>
        <Pressable testID="preview-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={isDark ? dark.ink : theme.color.onSurface} /></Pressable>
        <View style={styles.urlBar}><Ionicons name="lock-closed" size={11} color={theme.color.onSurfaceMuted} /><Text style={styles.urlText}>{publicShopOriginDisplay()}/{data.seller.handle}</Text></View>
        <Pressable testID="preview-refresh" onPress={load}><Ionicons name="refresh" size={22} color={isDark ? dark.ink : theme.color.onSurface} /></Pressable>
      </View>
      <ScrollView style={[styles.frame, isDark && { backgroundColor: dark.bg }]} contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={[styles.banner, !shop.header_image_url && { backgroundColor: brand }]}>
          {shop.header_image_url ? (
            <Image source={{ uri: shop.header_image_url }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : null}
          <LinearGradient colors={['transparent', 'rgba(0,0,0,0.45)']} style={StyleSheet.absoluteFill} />
          <View style={{ padding: 20, marginTop: 40 }}>
            <Text raw style={styles.shopTitle}>{shop.title || data.seller.handle}</Text>
            {shop.tagline ? <Text raw style={styles.shopTag}>{shop.tagline}</Text> : null}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <View style={styles.heroChip}><Ionicons name="checkmark-circle" size={12} color="#fff" /><Text style={styles.heroChipText}>{data.products.length} products</Text></View>
              {shop.whatsapp_number ? <View style={styles.heroChip}><Ionicons name="logo-whatsapp" size={12} color="#fff" /><Text style={styles.heroChipText}>WhatsApp</Text></View> : null}
            </View>
          </View>
        </View>

        {data.groups.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, padding: 16 }}>
            <Pressable onPress={() => setGroupFilter(null)} style={[styles.chip, isDark && { backgroundColor: dark.surface, borderColor: '#2E2E2C' }, !groupFilter && { backgroundColor: brand }]}>
              <Text style={[styles.chipText, isDark && { color: dark.ink }, !groupFilter && { color: '#fff' }]}>All</Text>
            </Pressable>
            {data.groups.map((g: any) => (
              <Pressable key={g.id} onPress={() => setGroupFilter(g.id)} style={[styles.chip, isDark && { backgroundColor: dark.surface, borderColor: '#2E2E2C' }, groupFilter === g.id && { backgroundColor: brand }]}>
                <Text style={[styles.chipText, isDark && { color: dark.ink }, groupFilter === g.id && { color: '#fff' }]}>{g.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        <View style={styles.grid}>
          {products.map((p: any) => {
            const col = STATUS_COLORS[p.status] || { bg: '#EEE', fg: '#444' };
            return (
              <View key={p.id} style={[styles.card, isDark && { backgroundColor: dark.surface }]}>
                {p.image_urls?.[0] ? (
                  <Image source={{ uri: thumb(p.image_urls[0], 400) }} style={styles.cardImg} contentFit="cover" />
                ) : <View style={[styles.cardImg, { backgroundColor: theme.color.surfaceTertiary }]} />}
                <View style={{ padding: 10 }}>
                  <Text raw numberOfLines={1} style={{ fontWeight: '700', color: isDark ? dark.ink : theme.color.onSurface }}>{p.title}</Text>
                  <Text style={{ color: brand, fontWeight: '700', marginTop: 2 }}>{money(p.price, shop.currency)}</Text>
                  <Text style={{ color: isDark ? dark.mute : theme.color.onSurfaceMuted, fontSize: 11 }}>MOQ {p.min_quantity}</Text>
                  <View style={[styles.statusBadge, { backgroundColor: col.bg }]}>
                    <Text style={{ color: col.fg, fontSize: 10, fontWeight: '700' }}>{p.status}</Text>
                  </View>
                </View>
              </View>
            );
          })}
          {products.length === 0 ? (
            <Text style={{ padding: 24, textAlign: 'center', width: '100%', color: theme.color.onSurfaceMuted }}>No products in this category yet.</Text>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, backgroundColor: theme.color.surfaceSecondary, borderBottomWidth: 1, borderBottomColor: theme.color.border },
  urlBar: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: theme.color.surfaceTertiary, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  urlText: { fontSize: 12, color: theme.color.onSurfaceMuted },
  frame: { flex: 1, backgroundColor: '#fff' },
  banner: { height: 200 },
  shopTitle: { color: '#fff', fontSize: 24, fontWeight: '700' },
  shopTag: { color: '#fff', opacity: 0.9, marginTop: 4, fontSize: 13 },
  heroChip: { flexDirection: 'row', gap: 4, alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.22)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  heroChipText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  chip: { paddingHorizontal: 14, height: 32, borderRadius: 999, backgroundColor: theme.color.surfaceTertiary, alignItems: 'center', justifyContent: 'center' },
  chipText: { fontSize: 12, fontWeight: '600', color: theme.color.onSurface },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 16 },
  card: { width: (W - 16 * 3) / 2, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: theme.color.border, overflow: 'hidden' },
  cardImg: { width: '100%', height: 120 },
  statusBadge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, marginTop: 6 },
});
