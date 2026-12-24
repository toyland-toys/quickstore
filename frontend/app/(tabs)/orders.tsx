import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable, FlatList, ActivityIndicator, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { theme } from '@/src/theme';
import { api } from '@/src/api/client';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';

const TABS = ['Pending', 'Accepted', 'Shipped'] as const;
type Tab = typeof TABS[number];
const PAGE_SIZE = 30;

export default function Orders() {
  const [tab, setTab] = useState<Tab>('Pending');
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [minTotal, setMinTotal] = useState('');
  const [maxTotal, setMaxTotal] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [appliedMinTotal, setAppliedMinTotal] = useState('');
  const [appliedMaxTotal, setAppliedMaxTotal] = useState('');
  const [appliedDateFrom, setAppliedDateFrom] = useState('');
  const [appliedDateTo, setAppliedDateTo] = useState('');

  const buildParams = useCallback((offset: number) => {
    const params = new URLSearchParams();
    params.set('status', tab);
    if (appliedMinTotal) params.set('min_total', appliedMinTotal);
    if (appliedMaxTotal) params.set('max_total', appliedMaxTotal);
    if (appliedDateFrom) params.set('date_from', appliedDateFrom);
    if (appliedDateTo) params.set('date_to', appliedDateTo);
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    return params;
  }, [tab, appliedMinTotal, appliedMaxTotal, appliedDateFrom, appliedDateTo]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r: any = await api(`/orders?${buildParams(0)}`);
      setItems(r.items);
      setTotal(r.total);
    } finally { setLoading(false); }
  }, [buildParams]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const loadMore = async () => {
    if (loadingMore || items.length >= total) return;
    setLoadingMore(true);
    try {
      const r: any = await api(`/orders?${buildParams(items.length)}`);
      setItems((cur) => [...cur, ...r.items]);
    } finally { setLoadingMore(false); }
  };

  const advance = async (id: string, next: string) => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await api(`/orders/${id}/status`, { method: 'PUT', body: { status: next } });
    load();
  };

  const applyFilters = () => {
    setAppliedMinTotal(minTotal); setAppliedMaxTotal(maxTotal);
    setAppliedDateFrom(dateFrom); setAppliedDateTo(dateTo);
    setFiltersOpen(false);
  };

  const clearFilters = () => {
    setMinTotal(''); setMaxTotal(''); setDateFrom(''); setDateTo('');
    setAppliedMinTotal(''); setAppliedMaxTotal(''); setAppliedDateFrom(''); setAppliedDateTo('');
    setFiltersOpen(false);
  };

  const activeFilterCount = (appliedMinTotal || appliedMaxTotal ? 1 : 0) + (appliedDateFrom || appliedDateTo ? 1 : 0);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={styles.title}>Orders</Text>
          <Pressable testID="orders-filters-btn" onPress={() => setFiltersOpen(true)} style={styles.filterBtn}>
            <Ionicons name="options-outline" size={20} color={theme.color.brand} />
            {activeFilterCount > 0 ? <View style={styles.filterDot} /> : null}
          </Pressable>
        </View>
        <View style={styles.tabs}>
          {TABS.map(t => (
            <Pressable key={t} testID={`orders-tab-${t}`} onPress={() => setTab(t)} style={[styles.tab, tab === t && styles.tabActive]}>
              <Text style={[styles.tabText, tab === t && { color: theme.color.onSurface }]}>{t}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {!loading ? <Text style={styles.resultCount}>{total} order{total === 1 ? '' : 's'}</Text> : null}
      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.color.brand} /></View>
      ) : items.length === 0 ? (
        <View style={styles.empty}><Text style={{ color: theme.color.onSurfaceMuted }}>No {tab.toLowerCase()} orders match.</Text></View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={i => i.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 16 }} /> : null}
          renderItem={({ item }) => (
            <View style={styles.card} testID={`order-card-${item.id}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '700', fontSize: 15 }}>{item.buyer_name}</Text>
                <Text style={{ color: theme.color.brand, fontWeight: '700' }}>₹{item.total.toFixed(0)}</Text>
              </View>
              <Text style={{ color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 }}>{item.buyer_mobile}</Text>
              <Text style={{ fontSize: 12, color: theme.color.onSurfaceMuted, marginTop: 2 }}>{item.items.length} items · {item.buyer_address}</Text>
              <View style={{ height: 1, backgroundColor: theme.color.divider, marginVertical: 10 }} />
              {item.items.slice(0, 3).map((it: any, i: number) => (
                <Text key={i} style={{ fontSize: 12, color: theme.color.onSurface }}>{it.quantity}× {it.title}</Text>
              ))}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                {tab === 'Pending' && (
                  <>
                    <Pressable testID={`accept-${item.id}`} style={[styles.cta, { backgroundColor: theme.color.brand }]} onPress={() => advance(item.id, 'Accepted')}>
                      <Text style={{ color: theme.color.onBrand, fontWeight: '700' }}>Accept</Text>
                    </Pressable>
                    <Pressable style={[styles.cta, { backgroundColor: theme.color.surfaceTertiary }]} onPress={() => advance(item.id, 'Cancelled')}>
                      <Text style={{ color: theme.color.onSurface, fontWeight: '600' }}>Decline</Text>
                    </Pressable>
                  </>
                )}
                {tab === 'Accepted' && (
                  <Pressable testID={`ship-${item.id}`} style={[styles.cta, { backgroundColor: theme.color.brand }]} onPress={() => advance(item.id, 'Shipped')}>
                    <Text style={{ color: theme.color.onBrand, fontWeight: '700' }}>Mark shipped</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        />
      )}

      <Modal visible={filtersOpen} animationType="slide" transparent onRequestClose={() => setFiltersOpen(false)}>
        <Pressable style={styles.modalBg} onPress={() => setFiltersOpen(false)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.sheetTitle}>Filters</Text>

            <Text style={styles.sheetLabel}>Order total (₹)</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-min-total" placeholder="Min" keyboardType="decimal-pad" value={minTotal} onChangeText={setMinTotal} />
              </View>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-max-total" placeholder="Max" keyboardType="decimal-pad" value={maxTotal} onChangeText={setMaxTotal} />
              </View>
            </View>

            <Text style={styles.sheetLabel}>Date range (YYYY-MM-DD)</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-date-from" placeholder="From" value={dateFrom} onChangeText={setDateFrom} />
              </View>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-date-to" placeholder="To" value={dateTo} onChangeText={setDateTo} />
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
              <Pressable testID="filter-clear-btn" onPress={clearFilters} style={styles.clearBtn}>
                <Text style={styles.clearBtnText}>Clear</Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <PrimaryButton testID="filter-apply-btn" title="Apply" onPress={applyFilters} />
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { paddingHorizontal: 20, paddingTop: 8 },
  title: { fontSize: 28, fontWeight: '700' },
  filterBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  filterDot: { position: 'absolute', top: 8, right: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: theme.color.brand },
  tabs: { flexDirection: 'row', backgroundColor: theme.color.surfaceTertiary, borderRadius: 999, padding: 4, marginTop: 12 },
  tab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 999 },
  tabActive: { backgroundColor: theme.color.surfaceSecondary },
  tabText: { color: theme.color.onSurfaceMuted, fontWeight: '600', fontSize: 13 },
  resultCount: { color: theme.color.onSurfaceMuted, fontSize: 12, paddingHorizontal: 20, marginTop: 10 },
  card: { backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 16, marginBottom: 10, borderWidth: 1, borderColor: theme.color.border },
  cta: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, flex: 1, alignItems: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: theme.color.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 },
  sheetTitle: { fontSize: 17, fontWeight: '700', marginBottom: 16 },
  sheetLabel: { fontSize: 13, fontWeight: '600', color: theme.color.onSurfaceMuted, marginBottom: 8 },
  clearBtn: { paddingHorizontal: 18, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, alignItems: 'center', justifyContent: 'center' },
  clearBtnText: { color: theme.color.onSurfaceMuted, fontWeight: '600' },
});
