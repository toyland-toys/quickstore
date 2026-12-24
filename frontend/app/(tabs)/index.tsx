import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/src/theme';
import { api } from '@/src/api/client';
import { publicShopOriginDisplay } from '@/src/config';

export default function Home() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [recent, setRecent] = useState<any[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [lowStock, setLowStock] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [criticalBanner, setCriticalBanner] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      // Counts come from `total` on each filtered/paginated query rather
      // than fetching every product/order and counting client-side, which
      // would silently undercount once a seller has more than one page.
      const [m, recentOrders, pendingRes, limitedRes, outRes, n]: any = await Promise.all([
        api('/me'),
        api('/orders?limit=3'),
        api('/orders?status=Pending&limit=1'),
        api(`/products?status=${encodeURIComponent('Limited stock')}&limit=1`),
        api(`/products?status=${encodeURIComponent('Out of stock')}&limit=1`),
        api('/notifications'),
      ]);
      setMe(m);
      setRecent(recentOrders.items);
      setPendingCount(pendingRes.total);
      setLowStock(limitedRes.total + outRes.total);
      setUnreadCount(n.unread_count);
      setCriticalBanner(n.notifications.find((x: any) => x.priority === 'critical' && !x.dismissed) || null);
    } catch {}
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const dismissBanner = async () => {
    if (!criticalBanner) return;
    const id = criticalBanner.id;
    setCriticalBanner(null);
    try {
      await api(`/notifications/${id}/dismiss`, { method: 'POST' });
    } catch {}
  };

  const sub = me?.subscription;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={{ padding: 20, paddingBottom: 100 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View>
            <Text style={styles.hello}>Hello,</Text>
            <Text style={styles.shopName} testID="home-shop-name">{me?.shop?.title || me?.handle || 'your shop'}</Text>
            <Text style={styles.handleLine}>{publicShopOriginDisplay()}/{me?.handle || '—'}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable testID="home-notifications-btn" onPress={() => router.push('/notifications')} style={styles.iconBtn}>
              <Ionicons name="notifications-outline" size={22} color={theme.color.onSurface} />
              {unreadCount > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
                </View>
              ) : null}
            </Pressable>
            <Pressable testID="home-settings-btn" onPress={() => router.push('/settings')} style={styles.iconBtn}>
              <Ionicons name="settings-outline" size={22} color={theme.color.onSurface} />
            </Pressable>
          </View>
        </View>

        {criticalBanner ? (
          <View testID="home-critical-banner" style={styles.criticalBanner}>
            <Ionicons name="warning" size={20} color="#B3261E" style={{ marginTop: 1 }} />
            <Text style={styles.criticalBannerText}>{criticalBanner.text}</Text>
            <Pressable testID="home-critical-banner-close" onPress={dismissBanner} hitSlop={10}>
              <Ionicons name="close" size={18} color="#B3261E" />
            </Pressable>
          </View>
        ) : null}

        {sub && sub.plan === 'free' && sub.days_left !== null && sub.days_left <= 3 ? (
          <Pressable
            testID="home-trial-banner"
            onPress={() => router.push('/plans-billing')}
            style={[styles.trialBanner, !sub.active && styles.trialBannerExpired]}
          >
            <Ionicons
              name={sub.active ? 'time-outline' : 'alert-circle'}
              size={20}
              color={sub.active ? theme.color.warning : theme.color.error}
            />
            <Text style={[styles.trialBannerText, !sub.active && styles.trialBannerTextExpired]}>
              {sub.active
                ? `Your free trial ends in ${sub.days_left} day${sub.days_left === 1 ? '' : 's'}. Tap to upgrade.`
                : 'Your free trial has ended — your storefront is offline. Tap to upgrade.'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={theme.color.onSurfaceMuted} />
          </Pressable>
        ) : null}

        <View style={styles.statsRow}>
          <View style={[styles.statCard, { marginRight: 8 }]}>
            <Text style={styles.statLabel}>Pending orders</Text>
            <Text style={styles.statValue} testID="home-pending-count">{pendingCount}</Text>
          </View>
          <View style={[styles.statCard, { marginLeft: 8 }]}>
            <Text style={styles.statLabel}>Low / out of stock</Text>
            <Text style={styles.statValue}>{lowStock}</Text>
          </View>
        </View>

        <Text style={styles.section}>Quick actions</Text>
        <View style={{ gap: 10 }}>
          <Pressable testID="home-add-product-btn" onPress={() => router.push('/product/new')} style={styles.action}>
            <Ionicons name="add-circle" size={22} color={theme.color.brand} />
            <Text style={styles.actionText}>Add product</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.color.onSurfaceMuted} />
          </Pressable>
          <Pressable testID="home-groups-btn" onPress={() => router.push('/groups')} style={styles.action}>
            <Ionicons name="folder-outline" size={22} color={theme.color.brand} />
            <Text style={styles.actionText}>Manage groups</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.color.onSurfaceMuted} />
          </Pressable>
          <Pressable testID="home-customize-btn" onPress={() => router.push('/(tabs)/store')} style={styles.action}>
            <Ionicons name="color-palette-outline" size={22} color={theme.color.brand} />
            <Text style={styles.actionText}>Customize store</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.color.onSurfaceMuted} />
          </Pressable>
          <Pressable testID="home-preview-btn" onPress={() => router.push('/storefront-preview')} style={styles.action}>
            <Ionicons name="eye-outline" size={22} color={theme.color.brand} />
            <Text style={styles.actionText}>Preview shop</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.color.onSurfaceMuted} />
          </Pressable>
          <Pressable testID="home-visitors-btn" onPress={() => router.push('/visitors')} style={styles.action}>
            <Ionicons name="people-outline" size={22} color={theme.color.brand} />
            <Text style={styles.actionText}>Visitors</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.color.onSurfaceMuted} />
          </Pressable>
          <Pressable testID="home-plans-billing-btn" onPress={() => router.push('/plans-billing')} style={styles.action}>
            <Ionicons name="card-outline" size={22} color={theme.color.brand} />
            <Text style={styles.actionText}>Plans & Billing</Text>
            <Ionicons name="chevron-forward" size={18} color={theme.color.onSurfaceMuted} />
          </Pressable>
        </View>

        <Text style={styles.section}>Recent orders</Text>
        {recent.length === 0 ? (
          <View style={styles.empty}><Text style={{ color: theme.color.onSurfaceMuted }}>No orders yet. Share your shop link to start receiving orders.</Text></View>
        ) : recent.map(o => (
          <View key={o.id} style={styles.orderRow}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '700' }}>{o.buyer_name}</Text>
              <Text style={{ color: theme.color.onSurfaceMuted, fontSize: 12 }}>{o.items.length} items · ₹{o.total.toFixed(0)}</Text>
            </View>
            <Text style={{ color: theme.color.brand, fontWeight: '600' }}>{o.status}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  hello: { color: theme.color.onSurfaceMuted, fontSize: 13 },
  shopName: { fontSize: 22, fontWeight: '700', color: theme.color.onSurface, marginTop: 2 },
  handleLine: { color: theme.color.brand, fontSize: 12, marginTop: 2 },
  iconBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: theme.color.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  criticalBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#F4D9D6', borderRadius: 12, padding: 12, marginTop: 14, borderWidth: 1, borderColor: '#E3B6B0' },
  criticalBannerText: { flex: 1, fontSize: 13, color: '#B3261E', fontWeight: '600' },
  trialBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#FBEFD0', borderRadius: 14, padding: 14, marginTop: 16, borderWidth: 1, borderColor: '#EBD9A6' },
  trialBannerExpired: { backgroundColor: '#F2DCDC', borderColor: '#E3BDBD' },
  trialBannerText: { flex: 1, fontSize: 13, fontWeight: '600', color: theme.color.warning },
  trialBannerTextExpired: { color: theme.color.error },
  statsRow: { flexDirection: 'row', marginTop: 20 },
  statCard: { flex: 1, backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: theme.color.border },
  statLabel: { color: theme.color.onSurfaceMuted, fontSize: 12 },
  statValue: { fontSize: 28, fontWeight: '700', marginTop: 6 },
  section: { fontSize: 14, fontWeight: '700', marginTop: 24, marginBottom: 12 },
  action: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.brandTertiary, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 16, gap: 12 },
  actionText: { flex: 1, color: theme.color.onSurface, fontWeight: '600' },
  empty: { padding: 16, backgroundColor: theme.color.surfaceSecondary, borderRadius: 12, borderWidth: 1, borderColor: theme.color.border },
  orderRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 12, marginBottom: 8, borderWidth: 1, borderColor: theme.color.border },
});
