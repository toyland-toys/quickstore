import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable, FlatList, ActivityIndicator, Alert, TextInput, Modal, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/src/theme';
import { api, getAdminPin } from '@/src/api/client';

const PLAN_KEYS = ['free', 'standard', 'business', 'enterprise'];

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

async function adminApi<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const pin = await getAdminPin();
  return api<T>(path, { ...opts, auth: false, headers: { 'x-admin-pin': pin || '' } } as any);
}

export default function AdminSellers() {
  const router = useRouter();
  const [sellers, setSellers] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (q?: string) => {
    setLoading(true);
    try {
      const [list, s] = await Promise.all([
        adminApi(`/admin/sellers${q ? `?q=${encodeURIComponent(q)}` : ''}`),
        adminApi('/admin/stats'),
      ]);
      setSellers(list.sellers);
      setTotal(list.total);
      setStats(s);
    } catch (e: any) {
      Alert.alert('Could not load sellers', e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const openDetail = async (sellerId: string) => {
    setDetailLoading(true);
    try {
      const d = await adminApi(`/admin/sellers/${sellerId}`);
      setDetail(d);
    } catch (e: any) {
      Alert.alert('Could not load seller', e.message);
    } finally {
      setDetailLoading(false);
    }
  };

  const setPlan = async (planKey: string) => {
    if (!detail) return;
    setBusy(true);
    try {
      const sub = await adminApi(`/admin/sellers/${detail.id}/subscription`, { method: 'PUT', body: { plan: planKey } });
      setDetail({ ...detail, subscription: sub });
      load(query);
    } catch (e: any) {
      Alert.alert('Could not change plan', e.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteSeller = () => {
    if (!detail) return;
    Alert.alert(
      'Delete this seller fully?',
      `This permanently removes ${detail.mobile_number} (${detail.handle || 'no handle'}) and all of their products, orders, groups, and visitors. Their mobile number becomes available for a fresh signup. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete permanently',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await adminApi(`/admin/sellers/${detail.id}`, {
                method: 'DELETE',
                body: { confirm_mobile_number: detail.mobile_number },
              });
              setDetail(null);
              load(query);
            } catch (e: any) {
              Alert.alert('Could not delete seller', e.message);
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="admin-sellers-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Sellers</Text>
        <View style={{ width: 26 }} />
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
            <Text style={styles.statLabel}>Products</Text>
            <Text style={styles.statValue}>{stats.total_products}</Text>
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

      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.color.brand} /></View>
      ) : (
        <FlatList
          data={sellers}
          keyExtractor={(i) => i.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          ListHeaderComponent={<Text style={styles.resultCount}>{total} seller{total === 1 ? '' : 's'}</Text>}
          renderItem={({ item }) => (
            <Pressable testID={`seller-row-${item.id}`} style={styles.row} onPress={() => openDetail(item.id)}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{item.shop_title || item.handle || item.mobile_number}</Text>
                <Text style={styles.rowSub}>{item.mobile_number} · {item.handle ? `/${item.handle}` : 'no handle'}</Text>
                <Text style={styles.rowSub}>Signed up {timeAgo(item.created_at)}</Text>
              </View>
              <View style={styles.planPill}>
                <Text style={styles.planPillText}>{item.subscription.plan_name}</Text>
              </View>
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

              <View style={styles.statsRow}>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Products</Text>
                  <Text style={styles.statValue}>{detail.counts.products}</Text>
                </View>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Orders</Text>
                  <Text style={styles.statValue}>{detail.counts.orders}</Text>
                </View>
                <View style={styles.statCard}>
                  <Text style={styles.statLabel}>Visitors</Text>
                  <Text style={styles.statValue}>{detail.counts.visitors}</Text>
                </View>
              </View>

              <Text style={styles.heading}>Plan</Text>
              <Text style={styles.detailSub}>
                Current: {detail.subscription.plan_name} ({detail.subscription.active ? 'active' : 'inactive'})
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                {PLAN_KEYS.map((key) => (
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

              <View style={{ height: 32 }} />
              <Pressable testID="delete-seller-btn" style={styles.deleteBtn} onPress={deleteSeller} disabled={busy}>
                {busy ? <ActivityIndicator color="#fff" /> : (
                  <>
                    <Ionicons name="trash" size={18} color="#fff" />
                    <Text style={styles.deleteBtnText}>Delete seller permanently</Text>
                  </>
                )}
              </Pressable>
            </ScrollView>
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  statsRow: { flexDirection: 'row', paddingHorizontal: 16, marginBottom: 10, gap: 8 },
  statCard: { flex: 1, backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: theme.color.border },
  statLabel: { color: theme.color.onSurfaceMuted, fontSize: 11 },
  statValue: { fontSize: 20, fontWeight: '700', marginTop: 2 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.color.surfaceSecondary, borderRadius: 12, marginHorizontal: 16, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: theme.color.border },
  searchInput: { flex: 1, fontSize: 14, color: theme.color.onSurface },
  resultCount: { color: theme.color.onSurfaceMuted, fontSize: 12, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 14, marginBottom: 8, borderWidth: 1, borderColor: theme.color.border },
  rowTitle: { fontWeight: '700', fontSize: 15 },
  rowSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  planPill: { backgroundColor: theme.color.brandTertiary, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  planPillText: { fontSize: 11, fontWeight: '700', color: theme.color.brand },
  detailName: { fontSize: 22, fontWeight: '700' },
  detailSub: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 4 },
  heading: { fontSize: 16, fontWeight: '700', marginTop: 24 },
  planBtn: { borderWidth: 1, borderColor: theme.color.border, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  planBtnActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  planBtnText: { fontSize: 13, fontWeight: '600', color: theme.color.onSurface, textTransform: 'capitalize' },
  planBtnTextActive: { color: theme.color.onBrand },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: theme.color.error, borderRadius: 14, paddingVertical: 14 },
  deleteBtnText: { color: '#fff', fontWeight: '700' },
});
