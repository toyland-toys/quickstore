import React, { useCallback, useRef, useState } from 'react';
import { View, Pressable, FlatList, ActivityIndicator, Linking } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { SearchBar, ui } from '@/src/components/ui';
import { English } from '@/src/i18n';
import { download } from '@/src/utils/download';
import { notify, confirmAction } from '@/src/utils/alert';

const STATUS_FILTERS = ['pending', 'approved', 'rejected', 'all'] as const;
type StatusFilter = typeof STATUS_FILTERS[number];
const PAGE_SIZE = 30;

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

/** Admin review queue for manually-verified UPI payments (see
 * app/pay-upi.tsx). Stripe payments need no review -- they're granted
 * automatically by the webhook -- so this screen only ever shows UPI
 * requests. */
export default function AdminPayments() {
  useThemeMode();
  const router = useRouter();
  const [filter, setFilter] = useState<StatusFilter>('pending');
  const [q, setQ] = useState('');
  const newest = useRef(0);
  const [requests, setRequests] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const qsFor = useCallback((f: StatusFilter, offset: number) => {
    const params = new URLSearchParams();
    if (f !== 'all') params.set('status', f);
    if (q.trim()) params.set('q', q.trim());
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    return params.toString();
  }, [q]);

  const load = useCallback(async (f: StatusFilter) => {
    setLoading(true);
    const mine = ++newest.current;
    try {
      const res: any = await adminApi(`/admin/payment-requests?${qsFor(f, 0)}`);
      if (mine !== newest.current) return; // a later search has already gone out
      setRequests(res.items);
      setTotal(res.total);
    } catch (e: any) {
      notify('Could not load payment requests', e.message);
    } finally {
      setLoading(false);
    }
  }, [qsFor]);

  useFocusEffect(useCallback(() => {
    const timer = setTimeout(() => load(filter), 200);
    return () => clearTimeout(timer);
  }, [load, filter]));

  const loadMore = async () => {
    if (loadingMore || requests.length >= total) return;
    setLoadingMore(true);
    try {
      const res: any = await adminApi(`/admin/payment-requests?${qsFor(filter, requests.length)}`);
      setRequests((cur) => [...cur, ...res.items]);
    } finally { setLoadingMore(false); }
  };

  const approve = (r: any) => {
    confirmAction(
      'Approve payment?',
      `Grant the ${r.plan} plan to ${r.seller_mobile_number || r.seller_id} for 1 year?`,
      { text: 'Approve', onPress: async () => {
        setBusyId(r.id);
        try {
          await adminApi(`/admin/payment-requests/${r.id}/approve`, { method: 'POST' });
          notify('Approved', 'The plan has been granted.');
          load(filter);
        } catch (e: any) {
          notify('Could not approve', e.message);
        } finally { setBusyId(null); }
      } },
    );
  };

  const reject = (r: any) => {
    confirmAction(
      'Reject payment?',
      `This marks the request from ${r.seller_mobile_number || r.seller_id} as rejected. No plan will be granted.`,
      { text: 'Reject', style: 'destructive', onPress: async () => {
        setBusyId(r.id);
        try {
          await adminApi(`/admin/payment-requests/${r.id}/reject`, { method: 'POST' });
          load(filter);
        } catch (e: any) {
          notify('Could not reject', e.message);
        } finally { setBusyId(null); }
      } },
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="admin-payments-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Payment Requests</Text>
        <Pressable testID="admin-payment-requests-download" hitSlop={8} onPress={() => download(() => adminApi('/admin/exports', { method: 'POST', body: { kind: 'payment-requests' } }))}><Text style={ui.link}>Excel</Text></Pressable>
      </View>

      <View style={{ flexDirection: 'row', paddingHorizontal: 16, marginBottom: 12 }}>
        <English><SearchBar testID="admin-payment-requests-search" value={q} onChange={setQ} placeholder="UTR, mobile, handle, shop or coupon" /></English>
      </View>

      <View style={styles.filterRow}>
        {STATUS_FILTERS.map((f) => (
          <Pressable key={f} testID={`admin-payments-filter-${f}`} onPress={() => setFilter(f)} style={[styles.filterChip, filter === f && styles.filterChipActive]}>
            <Text style={[styles.filterChipText, filter === f && styles.filterChipTextActive]}>{f[0].toUpperCase() + f.slice(1)}</Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator color={theme.color.brand} style={{ marginTop: 20 }} />
      ) : (
        <FlatList
          data={requests}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          ListEmptyComponent={<Text style={styles.empty}>No {filter === 'all' ? '' : filter} payment requests.</Text>}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 16 }} /> : null}
          renderItem={({ item }) => (
            <View style={styles.card} testID={`payment-request-${item.id}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={styles.plan}>{item.plan.charAt(0).toUpperCase() + item.plan.slice(1)} plan</Text>
                <Text style={styles.amount}>₹{item.amount_inr.toLocaleString('en-IN')}</Text>
              </View>
              <Text style={styles.sellerLine}>{item.seller_mobile_number || item.seller_id}{item.seller_handle ? ` · @${item.seller_handle}` : ''}</Text>
              <Text style={styles.utr}>UTR: {item.utr_ref}</Text>
              {item.screenshot_url ? (
                <Pressable onPress={() => Linking.openURL(item.screenshot_url).catch(() => {})}>
                  <Text style={styles.screenshotLink}>View screenshot</Text>
                </Pressable>
              ) : null}
              <Text style={styles.time}>{timeAgo(item.created_at)}</Text>

              {item.status === 'pending' ? (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                  <Pressable
                    testID={`approve-${item.id}`}
                    style={[styles.actionBtn, styles.approveBtn, busyId === item.id && { opacity: 0.6 }]}
                    onPress={() => approve(item)}
                    disabled={busyId !== null}
                  >
                    <Text style={styles.approveBtnText}>Approve</Text>
                  </Pressable>
                  <Pressable
                    testID={`reject-${item.id}`}
                    style={[styles.actionBtn, styles.rejectBtn, busyId === item.id && { opacity: 0.6 }]}
                    onPress={() => reject(item)}
                    disabled={busyId !== null}
                  >
                    <Text style={styles.rejectBtnText}>Reject</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={[styles.statusPill, item.status === 'approved' ? styles.statusApproved : styles.statusRejected]}>
                  <Text style={styles.statusPillText}>{item.status}</Text>
                </View>
              )}
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  filterRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 8 },
  filterChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  filterChipActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  filterChipText: { fontSize: 12, fontWeight: '600', color: theme.color.onSurface },
  filterChipTextActive: { color: theme.color.onBrand },
  empty: { textAlign: 'center', color: theme.color.onSurfaceMuted, marginTop: 40 },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  plan: { fontSize: 15, fontWeight: '700' },
  amount: { fontSize: 15, fontWeight: '700' },
  sellerLine: { fontSize: 13, color: theme.color.onSurface, marginTop: 4 },
  utr: { fontSize: 12, color: theme.color.onSurfaceMuted, marginTop: 4 },
  screenshotLink: { fontSize: 12, color: theme.color.brand, fontWeight: '600', marginTop: 4 },
  time: { fontSize: 11, color: theme.color.onSurfaceMuted, marginTop: 4 },
  actionBtn: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  approveBtn: { backgroundColor: theme.color.brand },
  approveBtnText: { color: theme.color.onBrand, fontWeight: '700', fontSize: 13 },
  rejectBtn: { borderWidth: 1, borderColor: theme.color.error },
  rejectBtnText: { color: theme.color.error, fontWeight: '700', fontSize: 13 },
  statusPill: { alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  statusApproved: { backgroundColor: theme.color.brandTertiary },
  statusRejected: { backgroundColor: theme.color.red.bg },
  statusPillText: { fontSize: 11, fontWeight: '700', textTransform: 'capitalize' },
}));
