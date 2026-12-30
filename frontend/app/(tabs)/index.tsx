import React, { useCallback, useState } from 'react';
import { View, ScrollView, Pressable, RefreshControl, Platform } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api, workInShop } from '@/src/api/client';
import { PLAN_TITLE, publicShopOriginDisplay } from '@/src/config';
import { money, useRole } from '@/src/session';
import { HOME, loadHome } from '@/src/api/ahead';
import { peek } from '@/src/api/cache';
import { MenuRow, SkeletonRows, ThemeButton } from '@/src/components/ui';

export default function Home() {
  useThemeMode();
  const router = useRouter();
  const role = useRole();
  const [me, setMe] = useState<any>(() => peek(HOME.me) || null);
  // Null until known: "No orders yet" shouldn't flash at someone who has orders.
  const [recent, setRecent] = useState<any[] | null>(() => peek(HOME.recent)?.items || null);
  const [pendingCount, setPendingCount] = useState<number | null>(() => peek(HOME.pending)?.total ?? null);
  const [lowStock, setLowStock] = useState<number | null>(() => {
    const low = peek(HOME.low), out = peek(HOME.out);
    return low && out ? low.total + out.total : null;
  });
  const [refreshing, setRefreshing] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [criticalBanner, setCriticalBanner] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      // Counts come from `total` on each filtered/paginated query rather
      // than fetching every product/order and counting client-side, which
      // would silently undercount once a seller has more than one page.
      const { me: m, recent: recentOrders, pending: pendingRes, low, out, notes: n } = await loadHome();
      setMe(m);
      setRecent(recentOrders.items);
      setPendingCount(pendingRes.total);
      setLowStock(low.total + out.total);
      setUnreadCount(n.unread_count);
      setCriticalBanner(n.notifications.find((x: any) => x.priority === 'critical' && !x.dismissed && !(x.about_plan && !m.subscription?.active)) || null);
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
          <View style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
            <Text style={styles.hello}>Hello,</Text>
            <Text raw style={styles.shopName} testID="home-shop-name">{me ? me.shop?.title || me.handle || 'your shop' : ' '}</Text>
            <Text style={styles.handleLine}>{publicShopOriginDisplay()}/{me?.handle || '—'}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <ThemeButton style={styles.iconBtn} />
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

        {me?.prepared ? (
          <View style={styles.trialBanner}>
            <Text style={styles.trialBannerText}>You are filling in this shop for a seller.</Text>
            <Pressable testID="home-finish-shop" hitSlop={10} onPress={() => { workInShop(null); router.dismissTo('/admin-shops'); }}><Text style={{ color: theme.color.brand, fontWeight: '700' }}>Finish</Text></Pressable>
          </View>
        ) : me?.shop_paused ? (
          <Pressable testID="home-paused-banner" onPress={() => router.push('/support')} style={[styles.trialBanner, styles.trialBannerExpired]}>
            <Ionicons name="pause-circle" size={20} color={theme.color.error} />
            <Text style={[styles.trialBannerText, styles.trialBannerTextExpired]}>{"Your shop is paused. Buyers can't see it right now. Contact support to open it again."}</Text>
          </Pressable>
        ) : null}

        {criticalBanner ? (
          <View testID="home-critical-banner" style={styles.criticalBanner}>
            <Ionicons name="warning" size={20} color={theme.color.red.fg} style={{ marginTop: 1 }} />
            <Text style={styles.criticalBannerText}>{criticalBanner.text}</Text>
            <Pressable testID="home-critical-banner-close" onPress={dismissBanner} hitSlop={10}>
              <Ionicons name="close" size={18} color={theme.color.red.fg} />
            </Pressable>
          </View>
        ) : null}

        {sub && (!sub.active || (sub.plan === 'free' && sub.days_left !== null && sub.days_left <= 3)) ? (
          <Pressable
            testID="home-trial-banner"
            disabled={role !== 'owner'}
            onPress={() => router.push(Platform.OS === 'web' ? '/plans-billing' : '/support')}
            style={[styles.trialBanner, !sub.active && styles.trialBannerExpired]}
          >
            <Ionicons
              name={sub.active ? 'time-outline' : 'alert-circle'}
              size={20}
              color={sub.active ? theme.color.warning : theme.color.error}
            />
            <Text style={[styles.trialBannerText, !sub.active && styles.trialBannerTextExpired]}>
              {sub.active
                ? `Your free trial ends in ${sub.days_left} day${sub.days_left === 1 ? '' : 's'}. Contact us to keep your shop open.`
                : role === 'owner'
                  ? 'Your plan has ended. Your shop is closed and nothing can be changed, but everything is kept. Contact us to open it again.'
                  : 'Your plan has ended. The shop is closed and nothing can be changed, but everything is kept. Ask the account owner to contact us.'}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={theme.color.onSurfaceMuted} />
          </Pressable>
        ) : null}

        <View style={styles.statsRow}>
          <View style={[styles.statCard, { marginRight: 8 }]}>
            <Text style={styles.statLabel}>Pending orders</Text>
            <Text style={styles.statValue} testID="home-pending-count">{pendingCount ?? '–'}</Text>
          </View>
          <View style={[styles.statCard, { marginLeft: 8 }]}>
            <Text style={styles.statLabel}>Low / out of stock</Text>
            <Text style={styles.statValue}>{lowStock ?? '–'}</Text>
          </View>
        </View>

        {role === 'staff' ? null : (
          <>
            <Text style={styles.section}>Quick actions</Text>
            <MenuRow testID="home-add-product-btn" icon="add-circle" title="Add product" onPress={() => router.push('/product/new')} />
            <MenuRow testID="home-groups-btn" icon="folder-outline" title="Manage groups" onPress={() => router.push('/groups')} />
            <MenuRow testID="home-customize-btn" icon="color-palette-outline" title="Customize store" onPress={() => router.push('/(tabs)/store')} />
            <MenuRow testID="home-preview-btn" icon="eye-outline" title="Preview shop" onPress={() => router.push('/storefront-preview')} />
            <MenuRow testID="home-reports-btn" icon="bar-chart-outline" title="Sales report" onPress={() => router.push('/reports')} />
            <MenuRow testID="home-discounts-btn" icon="pricetag-outline" title="Discount codes" onPress={() => router.push('/discounts')} />
            <MenuRow testID="home-reviews-btn" icon="star-outline" title="Reviews" onPress={() => router.push('/reviews')} />
            <MenuRow testID="home-visitors-btn" icon="people-outline" title="Visitors" onPress={() => router.push('/visitors')} />
            {role === 'owner' ? <MenuRow testID="home-plans-billing-btn" icon="card-outline" title={PLAN_TITLE} onPress={() => router.push('/plans-billing')} /> : null}
          </>
        )}

        <Text style={styles.section}>Recent orders</Text>
        {!recent ? <SkeletonRows count={2} /> : recent.length === 0 ? (
          <View style={styles.empty}><Text style={{ color: theme.color.onSurfaceMuted }}>No orders yet. Share your shop link to start receiving orders.</Text></View>
        ) : recent.map(o => (
          <Pressable key={o.id} testID={`home-order-${o.id}`} style={styles.orderRow} onPress={() => router.push({ pathname: '/order/[id]', params: { id: o.id } })}>
            <View style={{ flex: 1 }}>
              <Text raw style={{ fontWeight: '700' }}>{o.buyer_name}</Text>
              <Text style={{ color: theme.color.onSurfaceMuted, fontSize: 12 }}>{o.order_no ? `#${o.order_no} · ` : ''}{money(o.total, o.currency)}</Text>
            </View>
            <Text style={{ color: theme.color.brand, fontWeight: '600' }}>{o.status}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  hello: { color: theme.color.onSurfaceMuted, fontSize: 13 },
  shopName: { fontSize: 22, fontWeight: '700', color: theme.color.onSurface, marginTop: 2 },
  handleLine: { color: theme.color.brand, fontSize: 12, marginTop: 2 },
  iconBtn: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: theme.color.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { color: theme.color.onBrand, fontSize: 10, fontWeight: '700' },
  criticalBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: theme.color.red.bg, borderRadius: 12, padding: 12, marginTop: 14, borderWidth: 1, borderColor: theme.color.red.line },
  criticalBannerText: { flex: 1, fontSize: 13, color: theme.color.red.fg, fontWeight: '600' },
  trialBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: theme.color.amber.bg, borderRadius: 14, padding: 14, marginTop: 16, borderWidth: 1, borderColor: theme.color.amber.line },
  trialBannerExpired: { backgroundColor: theme.color.red.bg, borderColor: theme.color.red.line },
  trialBannerText: { flex: 1, fontSize: 13, fontWeight: '600', color: theme.color.warning },
  trialBannerTextExpired: { color: theme.color.error },
  statsRow: { flexDirection: 'row', marginTop: 20 },
  statCard: { flex: 1, backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: theme.color.border },
  statLabel: { color: theme.color.onSurfaceMuted, fontSize: 12 },
  statValue: { fontSize: 28, fontWeight: '700', marginTop: 6 },
  section: { fontSize: 14, fontWeight: '700', marginTop: 24, marginBottom: 12 },
  empty: { padding: 16, backgroundColor: theme.color.surfaceSecondary, borderRadius: 12, borderWidth: 1, borderColor: theme.color.border },
  orderRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 12, marginBottom: 8, borderWidth: 1, borderColor: theme.color.border },
}));
