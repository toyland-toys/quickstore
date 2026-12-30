import React, { useCallback, useState } from 'react';
import { View, Pressable, FlatList, ActivityIndicator, TextInput, Modal, ScrollView, Platform } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { adminApi, useAdmin } from '@/src/api/admin';
import { Chips, ui } from '@/src/components/ui';
import { download } from '@/src/utils/download';
import { notify, confirmAction } from '@/src/utils/alert';

const PAGE_SIZE = 30;
const ENDED = [
  { value: '', label: 'All' }, { value: '0', label: 'Plan ended' }, { value: '30', label: 'Ended 30+ days ago' },
  { value: '90', label: '90+ days' }, { value: '180', label: '180+ days' },
] as const;

function timeAgo(iso?: string) {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function AdminSellers() {
  useThemeMode();
  const router = useRouter();
  const role = useAdmin()?.role;
  const params = useLocalSearchParams<{ plan?: string; expiring_within_days?: string; suspended?: string; paused?: string; ended_days?: string }>();
  const [planKeys, setPlanKeys] = useState<string[]>([]);
  const [sellers, setSellers] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [extendDays, setExtendDays] = useState('');
  const [planDays, setPlanDays] = useState('');
  const [activeFilter, setActiveFilter] = useState<{ label: string; qs: string } | null>(null);
  const [ended, setEnded] = useState<string>(params.ended_days || '');
  const [lastQ, setLastQ] = useState<string | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);

  const buildQs = useCallback((q: string | undefined, offset: number) => {
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (activeFilter) new URLSearchParams(activeFilter.qs).forEach((v, k) => qs.set(k, v));
    if (ended) qs.set('ended_days', ended);
    qs.set('limit', String(PAGE_SIZE));
    qs.set('offset', String(offset));
    return qs.toString();
  }, [activeFilter, ended]);

  const load = useCallback(async (q?: string) => {
    setLoading(true);
    try {
      setLastQ(q);
      const [list, s] = await Promise.all([
        adminApi(`/admin/sellers?${buildQs(q, 0)}`),
        adminApi('/admin/stats'),
      ]);
      setSellers(list.sellers);
      setTotal(list.total);
      setStats(s);
    } catch (e: any) {
      notify('Could not load sellers', e.message);
    } finally {
      setLoading(false);
    }
  }, [buildQs]);

  const loadMore = async () => {
    if (loadingMore || sellers.length >= total) return;
    setLoadingMore(true);
    try {
      const list = await adminApi(`/admin/sellers?${buildQs(lastQ, sellers.length)}`);
      setSellers((cur) => [...cur, ...list.sellers]);
    } finally { setLoadingMore(false); }
  };

  // Pick up a drill-down filter from the admin dashboard's stat cards
  // (plan / expiring_within_days / suspended) the first time this screen
  // opens with one in the URL.
  React.useEffect(() => {
    if (params.plan) setActiveFilter({ label: `Plan: ${params.plan}`, qs: `plan=${params.plan}` });
    else if (params.expiring_within_days) setActiveFilter({ label: `Expiring within ${params.expiring_within_days} days`, qs: `expiring_within_days=${params.expiring_within_days}` });
    else if (params.suspended) setActiveFilter({ label: 'Suspended', qs: `suspended=${params.suspended}` });
    else if (params.paused) setActiveFilter({ label: 'Paused', qs: `paused=${params.paused}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  useFocusEffect(useCallback(() => {
    if (Platform.OS === 'web') adminApi('/admin/plans').then((plans: any) => setPlanKeys(Object.keys(plans))).catch(() => {});
  }, []));

  const openData = (view: 'products' | 'orders') => {
    const { id, shop_title, handle, mobile_number } = detail;
    setDetail(null);
    router.push({ pathname: '/admin-seller-data', params: { id, view, name: shop_title || handle || mobile_number } });
  };

  const openDetail = async (sellerId: string) => {
    setDetailLoading(true);
    setExtendDays('');
    setPlanDays('');
    try {
      const d = await adminApi(`/admin/sellers/${sellerId}`);
      setDetail(d);
    } catch (e: any) {
      notify('Could not load seller', e.message);
    } finally {
      setDetailLoading(false);
    }
  };

  const setPlan = async (planKey: string) => {
    if (!detail) return;
    const days = planDays.trim() ? parseInt(planDays, 10) : undefined;
    if (planDays.trim() && (isNaN(days as number) || (days as number) <= 0)) {
      notify('Invalid duration', 'Enter a positive number of days, or leave blank for the default.');
      return;
    }
    setBusy(true);
    try {
      const sub = await adminApi(`/admin/sellers/${detail.id}/subscription`, {
        method: 'PUT',
        body: days ? { plan: planKey, days } : { plan: planKey },
      });
      setDetail({ ...detail, subscription: sub });
      load(query);
    } catch (e: any) {
      notify('Could not change plan', e.message);
    } finally {
      setBusy(false);
    }
  };

  const extend = async () => {
    if (!detail) return;
    const days = parseInt(extendDays, 10);
    if (isNaN(days) || days <= 0) { notify('Invalid duration', 'Enter a positive number of days.'); return; }
    setBusy(true);
    try {
      const sub = await adminApi(`/admin/sellers/${detail.id}/extend`, { method: 'POST', body: { days } });
      setDetail({ ...detail, subscription: sub });
      setExtendDays('');
      load(query);
    } catch (e: any) {
      notify('Could not extend plan', e.message);
    } finally {
      setBusy(false);
    }
  };

  const togglePause = () => {
    if (!detail) return;
    const paused = !detail.shop_paused;
    confirmAction(
      paused ? 'Pause this shop?' : 'Open this shop again?',
      paused
        ? "Buyers can't open the shop link or order until you open it again. The seller can still use the app, and sees that the shop is paused."
        : 'Buyers can see the shop and order again straight away.',
      {
        text: paused ? 'Pause shop' : 'Open shop',
        onPress: async () => {
          setBusy(true);
          try {
            await adminApi(`/admin/sellers/${detail.id}/pause`, { method: 'PUT', body: { paused } });
            setDetail({ ...detail, shop_paused: paused });
            load(query);
          } catch (e: any) { notify('Could not change the shop', e.message); } finally { setBusy(false); }
        },
      },
    );
  };

  const toggleSuspend = () => {
    if (!detail) return;
    const suspending = !detail.is_suspended;
    confirmAction(
      suspending ? 'Suspend this seller?' : 'Reactivate this seller?',
      suspending
        ? 'Their app access and storefront are blocked immediately. Reversible at any time -- unlike delete, nothing is removed.'
        : 'Their app access and storefront become reachable again immediately.',
      {
        text: suspending ? 'Suspend' : 'Reactivate',
        style: suspending ? 'destructive' : 'default',
        onPress: async () => {
          setBusy(true);
          try {
            await adminApi(`/admin/sellers/${detail.id}/suspend`, { method: 'PUT', body: { suspended: suspending } });
            setDetail({ ...detail, is_suspended: suspending });
            load(query);
          } catch (e: any) {
            notify('Could not update suspension', e.message);
          } finally {
            setBusy(false);
          }
        },
      },
    );
  };

  const resetPin = () => {
    if (!detail) return;
    confirmAction(
      "Reset this seller's app PIN?",
      'They can set a new PIN the next time they open the app. Their sign-in (phone + OTP) is unaffected.',
      {
        text: 'Reset PIN',
        onPress: async () => {
          setBusy(true);
          try {
            await adminApi(`/admin/sellers/${detail.id}/reset-pin`, { method: 'POST' });
            setDetail({ ...detail, has_pin: false });
            notify('PIN reset', "The seller will be asked to set a new PIN next time they open the app.");
          } catch (e: any) {
            notify('Could not reset PIN', e.message);
          } finally {
            setBusy(false);
          }
        },
      },
    );
  };

  const deleteSeller = () => {
    if (!detail) return;
    const performDelete = async () => {
      setBusy(true);
      try {
        await adminApi(`/admin/sellers/${detail.id}`, {
          method: 'DELETE',
          body: { confirm_mobile_number: detail.mobile_number },
        });
        setDetail(null);
        load(query);
      } catch (e: any) {
        notify('Could not delete seller', e.message);
      } finally {
        setBusy(false);
      }
    };
    confirmAction(
      'Delete this seller fully?',
      `This permanently removes ${detail.mobile_number} (${detail.handle || 'no handle'}) and all of their products, orders, groups, and visitors. Their mobile number becomes available for a fresh signup. This cannot be undone.`,
      { text: 'Delete permanently', style: 'destructive', onPress: performDelete },
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="admin-sellers-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Sellers</Text>
        {role === 'support' ? <View style={{ width: 26 }} /> : <Pressable testID="admin-sellers-download" hitSlop={8} onPress={() => download(() => adminApi('/admin/exports', { method: 'POST', body: { kind: 'sellers' } }))}><Text style={ui.link}>Excel</Text></Pressable>}
      </View>

      {stats ? (
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statLabel}>Total sellers</Text>
            <Text style={styles.statValue}>{stats.total_sellers}</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statLabel}>New (7d)</Text>
            <Text style={styles.statValue}>{stats.new_sellers_last_7_days}</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statLabel}>Suspended</Text>
            <Text style={styles.statValue}>{stats.suspended_sellers}</Text>
          </View>
        </View>
      ) : null}

      <View style={styles.searchRow}>
        <Ionicons name="search" size={18} color={theme.color.onSurfaceMuted} />
        <TextInput
          testID="admin-sellers-search"
          style={styles.searchInput}
          placeholder="Search mobile, handle, or shop name"
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => load(query)}
          returnKeyType="search"
        />
      </View>

      <View style={{ paddingHorizontal: 16, paddingTop: 10 }}><Chips testID="sellers-ended" options={ENDED} value={ended as any} onChange={v => setEnded(v)} /></View>

      {activeFilter ? (
        <View style={styles.filterChipRow}>
          <View style={styles.filterChip}>
            <Text style={styles.filterChipText}>{activeFilter.label}</Text>
            <Pressable testID="admin-sellers-clear-filter" onPress={() => setActiveFilter(null)}>
              <Ionicons name="close-circle" size={16} color={theme.color.onSurfaceMuted} />
            </Pressable>
          </View>
        </View>
      ) : null}

      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.color.brand} /></View>
      ) : (
        <FlatList
          data={sellers}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          ListHeaderComponent={<Text style={styles.resultCount}>{total} seller{total === 1 ? '' : 's'}</Text>}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 16 }} /> : null}
          renderItem={({ item }) => (
            <Pressable testID={`seller-row-${item.id}`} style={styles.row} onPress={() => openDetail(item.id)}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{item.shop_title || item.handle || item.mobile_number}</Text>
                <Text style={styles.rowSub}>{item.mobile_number} · {item.handle ? `/${item.handle}` : 'no handle'}</Text>
                <Text style={styles.rowSub}>Signed up {timeAgo(item.created_at)}</Text>
                {item.subscription.active ? null : (
                  <Text style={[styles.rowSub, { color: theme.color.error }]}>Plan ended {timeAgo(item.subscription.period_end)} · {item.last_seen_at ? `last opened the app ${timeAgo(item.last_seen_at)}` : 'app use not recorded yet'}</Text>
                )}
              </View>
              {item.is_suspended ? (
                <View style={[styles.planPill, styles.suspendedPill]}>
                  <Text style={[styles.planPillText, styles.suspendedPillText]}>Suspended</Text>
                </View>
              ) : item.shop_paused ? (
                <View style={[styles.planPill, styles.suspendedPill]}>
                  <Text style={[styles.planPillText, styles.suspendedPillText]}>Paused</Text>
                </View>
              ) : (
                <View style={styles.planPill}>
                  <Text style={styles.planPillText}>{item.subscription.plan_name}</Text>
                </View>
              )}
            </Pressable>
          )}
        />
      )}

      <Modal visible={!!detail || detailLoading} animationType="slide" onRequestClose={() => setDetail(null)}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <View style={styles.header}>
            <Pressable testID="seller-detail-close" onPress={() => setDetail(null)}>
              <Ionicons name="close" size={26} color={theme.color.onSurface} />
            </Pressable>
            <Text style={styles.title}>Seller details</Text>
            <View style={{ width: 26 }} />
          </View>
          {detailLoading || !detail ? (
            <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.color.brand} /></View>
          ) : (
            <ScrollView contentContainerStyle={{ padding: 20 }}>
              <Text style={styles.detailName}>{detail.shop_title || detail.handle || 'Unnamed shop'}</Text>
              <Text style={styles.detailSub}>{detail.mobile_number}</Text>
              <Text style={styles.detailSub}>{detail.handle ? `/${detail.handle}` : 'No handle claimed'}</Text>
              <Text style={styles.detailSub}>Joined {timeAgo(detail.created_at)}</Text>
              <Text style={styles.detailSub}>{detail.last_seen_at ? `Last opened the app ${timeAgo(detail.last_seen_at)}` : 'App use not recorded yet'}</Text>
              {detail.is_suspended ? <Text style={[styles.detailSub, { color: theme.color.error, fontWeight: '700' }]}>Account suspended</Text> : null}
              {detail.shop_paused ? <Text testID="seller-paused" style={[styles.detailSub, { color: theme.color.error, fontWeight: '700' }]}>Shop paused</Text> : null}

              <View style={styles.statsRow}>
                <Pressable testID="seller-products-btn" style={styles.statCard} onPress={() => openData('products')}>
                  <Text style={styles.statLabel}>Products</Text>
                  <Text style={styles.statValue}>{detail.counts.products}</Text>
                  <Text style={ui.link}>View</Text>
                </Pressable>
                <Pressable testID="seller-orders-btn" style={styles.statCard} onPress={() => openData('orders')}>
                  <Text style={styles.statLabel}>Orders</Text>
                  <Text style={styles.statValue}>{detail.counts.orders}</Text>
                  <Text style={ui.link}>View</Text>
                </Pressable>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Visitors</Text>
                  <Text style={styles.statValue}>{detail.counts.visitors}</Text>
                </View>
              </View>

              <Text style={styles.heading}>Plan</Text>
              <Text style={styles.detailSub}>
                Current: {detail.subscription.plan_name} ({detail.subscription.active ? 'active' : 'inactive'})
                {detail.subscription.days_left !== null ? ` · ${detail.subscription.days_left}d left` : ''}
              </Text>
              {Platform.OS !== 'web' || role === 'support' ? null : (<>
              <Text style={styles.helper}>Grant a plan directly, with no payment needed. Optional custom duration below applies to the next plan tap.</Text>
              <TextInput
                testID="admin-plan-days-input"
                style={styles.daysInput}
                placeholder="Custom duration in days (optional)"
                keyboardType="number-pad"
                value={planDays}
                onChangeText={setPlanDays}
              />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {planKeys.map((key) => (
                  <Pressable
                    key={key}
                    testID={`set-plan-${key}`}
                    disabled={busy || detail.subscription.plan === key}
                    onPress={() => setPlan(key)}
                    style={[styles.planBtn, detail.subscription.plan === key && styles.planBtnActive]}
                  >
                    <Text style={[styles.planBtnText, detail.subscription.plan === key && styles.planBtnTextActive]}>
                      {key}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.heading}>Extend current plan</Text>
              <Text style={styles.helper}>Adds days on top of what they already have -- for a trial running out, or comping extra time without switching tiers.</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                <TextInput
                  testID="admin-extend-days-input"
                  style={[styles.daysInput, { flex: 1, marginTop: 0 }]}
                  placeholder="Days to add"
                  keyboardType="number-pad"
                  value={extendDays}
                  onChangeText={setExtendDays}
                />
                <Pressable testID="admin-extend-btn" style={styles.extendBtn} onPress={extend} disabled={busy}>
                  <Text style={styles.extendBtnText}>Extend</Text>
                </Pressable>
              </View>

              </>)}

              <Text style={styles.heading}>Account</Text>
              <Pressable testID="admin-reset-pin-btn" style={styles.secondaryBtn} onPress={resetPin} disabled={busy}>
                <Ionicons name="key-outline" size={18} color={theme.color.onSurface} />
                <Text style={styles.secondaryBtnText}>Reset app PIN</Text>
              </Pressable>
              {role === 'support' ? null : (<>
              <View style={{ height: 10 }} />
              <Pressable testID="admin-toggle-pause-btn" style={styles.secondaryBtn} onPress={togglePause} disabled={busy}>
                <Ionicons name={detail.shop_paused ? 'eye-outline' : 'eye-off-outline'} size={18} color={theme.color.onSurface} />
                <Text style={styles.secondaryBtnText}>{detail.shop_paused ? 'Open shop again' : 'Pause shop (hide from buyers)'}</Text>
              </Pressable>
              <View style={{ height: 10 }} />
              <Pressable testID="admin-toggle-suspend-btn" style={styles.secondaryBtn} onPress={toggleSuspend} disabled={busy}>
                <Ionicons name={detail.is_suspended ? 'play-circle-outline' : 'pause-circle-outline'} size={18} color={theme.color.onSurface} />
                <Text style={styles.secondaryBtnText}>{detail.is_suspended ? 'Reactivate account' : 'Suspend account (also blocks the app)'}</Text>
              </Pressable>

              </>)}

              {role === 'owner' ? (<>
              <Text style={[styles.heading, { color: theme.color.error }]}>Danger zone</Text>
              <Pressable testID="delete-seller-btn" style={styles.deleteBtn} onPress={deleteSeller} disabled={busy}>
                {busy ? <ActivityIndicator color={theme.color.onBrand} /> : (
                  <>
                    <Ionicons name="trash" size={18} color={theme.color.onBrand} />
                    <Text style={styles.deleteBtnText}>Delete seller permanently</Text>
                  </>
                )}
              </Pressable>
              </>) : null}
              <View style={{ height: 20 }} />
            </ScrollView>
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  statsRow: { flexDirection: 'row', paddingHorizontal: 16, marginBottom: 10, gap: 8 },
  statCard: { flex: 1, backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: theme.color.border },
  statLabel: { color: theme.color.onSurfaceMuted, fontSize: 11 },
  statValue: { fontSize: 20, fontWeight: '700', marginTop: 2 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.color.surfaceSecondary, borderRadius: 12, marginHorizontal: 16, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: theme.color.border },
  searchInput: { flex: 1, fontSize: 14, color: theme.color.onSurface },
  filterChipRow: { flexDirection: 'row', marginHorizontal: 16, marginTop: 10 },
  filterChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: theme.color.brandTertiary, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  filterChipText: { fontSize: 12, fontWeight: '600', color: theme.color.brand },
  resultCount: { color: theme.color.onSurfaceMuted, fontSize: 12, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 14, marginBottom: 8, borderWidth: 1, borderColor: theme.color.border },
  rowTitle: { fontWeight: '700', fontSize: 15 },
  rowSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  planPill: { backgroundColor: theme.color.brandTertiary, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  planPillText: { fontSize: 11, fontWeight: '700', color: theme.color.brand },
  suspendedPill: { backgroundColor: theme.color.red.bg },
  suspendedPillText: { color: theme.color.error },
  detailName: { fontSize: 22, fontWeight: '700' },
  detailSub: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 4 },
  heading: { fontSize: 16, fontWeight: '700', marginTop: 24 },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 4 },
  daysInput: { marginTop: 10, borderWidth: 1, borderColor: theme.color.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: theme.color.onSurface },
  planBtn: { borderWidth: 1, borderColor: theme.color.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  planBtnActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  planBtnText: { fontSize: 13, fontWeight: '600', color: theme.color.onSurface, textTransform: 'capitalize' },
  planBtnTextActive: { color: theme.color.onBrand },
  extendBtn: { backgroundColor: theme.color.brand, borderRadius: 10, paddingHorizontal: 18, justifyContent: 'center' },
  extendBtnText: { color: theme.color.onBrand, fontWeight: '700' },
  secondaryBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: theme.color.border, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: theme.color.surfaceSecondary },
  secondaryBtnText: { fontWeight: '600', color: theme.color.onSurface },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: theme.color.error, borderRadius: 14, paddingVertical: 14, marginTop: 10 },
  deleteBtnText: { color: theme.color.onBrand, fontWeight: '700' },
}));
