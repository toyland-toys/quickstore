import React, { useCallback, useRef, useState } from 'react';
import { View, Pressable, FlatList, TextInput, ActivityIndicator, Modal } from 'react-native';
import { Text, useT } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { theme, STATUS_COLORS, STATUS_OPTIONS, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { ui } from '@/src/components/ui';
import { currencySymbol, money, useRole } from '@/src/session';
import { notify } from '@/src/utils/alert';

const PAGE_SIZE = 30;
const STOCK_STATUSES = ['Available', 'Limited stock', 'Out of stock'];

export default function Catalog() {
  useThemeMode();
  const router = useRouter();
  const role = useRole();
  const t = useT();
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [groups, setGroups] = useState<any[]>([]);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const newest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [stockStatus, setStockStatus] = useState<string | null>(null);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  // Applied copies -- only these feed the query, so editing the modal's
  // fields doesn't refetch until "Apply" is pressed.
  const [appliedStockStatus, setAppliedStockStatus] = useState<string | null>(null);
  const [appliedMinPrice, setAppliedMinPrice] = useState('');
  const [appliedMaxPrice, setAppliedMaxPrice] = useState('');

  const buildParams = useCallback((offset: number) => {
    const params = new URLSearchParams();
    if (activeGroup) params.set('group_id', activeGroup);
    if (q) params.set('q', q);
    if (appliedStockStatus) params.set('status', appliedStockStatus);
    if (appliedMinPrice) params.set('min_price', appliedMinPrice);
    if (appliedMaxPrice) params.set('max_price', appliedMaxPrice);
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String(offset));
    return params;
  }, [activeGroup, q, appliedStockStatus, appliedMinPrice, appliedMaxPrice]);

  const load = useCallback(async () => {
    setLoading(true);
    const mine = ++newest.current;
    try {
      const [g, p]: any = await Promise.all([api('/groups'), api(`/products?${buildParams(0)}`)]);
      if (mine !== newest.current) return; // a later search has already gone out
      setGroups(g);
      setItems(p.items);
      setTotal(p.total);
    } finally { setLoading(false); }
  }, [buildParams]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const loadMore = async () => {
    if (loadingMore || items.length >= total) return;
    setLoadingMore(true);
    try {
      const p: any = await api(`/products?${buildParams(items.length)}`);
      setItems((cur) => [...cur, ...p.items]);
    } finally { setLoadingMore(false); }
  };

  // Staff can't open the product form, so a tap lets them set stock instead.
  const [stockFor, setStockFor] = useState<any>(null);
  const saveStock = async () => {
    const draft = stockFor.draft.trim();
    if (draft && !/^\d+$/.test(draft)) { notify('Check the stock', 'Use a whole number, such as 12'); return; }
    try {
      await api(`/products/${stockFor.id}/stock`, { method: 'PUT', body: { stock_qty: draft ? Number(draft) : null, status: stockFor.status } });
      setStockFor(null);
      load();
    } catch (e: any) { notify('Save failed', e.message); }
  };

  const applyFilters = () => {
    setAppliedStockStatus(stockStatus);
    setAppliedMinPrice(minPrice);
    setAppliedMaxPrice(maxPrice);
    setFiltersOpen(false);
  };

  const clearFilters = () => {
    setStockStatus(null); setMinPrice(''); setMaxPrice('');
    setAppliedStockStatus(null); setAppliedMinPrice(''); setAppliedMaxPrice('');
    setFiltersOpen(false);
  };

  const activeFilterCount = (appliedStockStatus ? 1 : 0) + (appliedMinPrice || appliedMaxPrice ? 1 : 0);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <View style={ui.row}>
          <Text style={styles.title}>Catalog</Text>
          {role === 'staff' ? null : <Pressable testID="catalog-bulk-btn" style={{ padding: 8 }} onPress={() => router.push('/bulk-upload')}><Text style={ui.link}>Upload many</Text></Pressable>}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
          <View style={styles.search}>
            <Ionicons name="search" size={18} color={theme.color.onSurfaceMuted} />
            <TextInput
              testID="catalog-search"
              placeholder={t('Search products')}
              placeholderTextColor="#A0A09D"
              style={{ flex: 1, fontSize: 15, color: theme.color.onSurface }}
              value={q}
              onChangeText={setQ}
              returnKeyType="search"
              onSubmitEditing={load}
            />
          </View>
          <Pressable testID="catalog-filters-btn" onPress={() => setFiltersOpen(true)} style={styles.filterBtn}>
            <Ionicons name="options-outline" size={20} color={theme.color.brand} />
            {activeFilterCount > 0 ? <View style={styles.filterDot} /> : null}
          </Pressable>
        </View>
      </View>

      <View style={styles.chipsWrap}>
        <FlatList
          horizontal
          data={[{ id: null, name: 'All' }, ...groups]}
          keyExtractor={(g, i) => g.id || `all-${i}`}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
          renderItem={({ item }) => {
            const active = activeGroup === item.id;
            return (
              <Pressable testID={`group-chip-${item.name}`} onPress={() => setActiveGroup(item.id)} style={[styles.chip, active && styles.chipActive]}>
                <Text raw={!!item.id} style={[styles.chipText, active && { color: theme.color.onBrand }]}>{item.name}</Text>
              </Pressable>
            );
          }}
        />
      </View>

      {!loading ? <Text style={styles.resultCount}>{total} product{total === 1 ? '' : 's'}</Text> : null}

      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.color.brand} /></View>
      ) : items.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="cube-outline" size={48} color={theme.color.onSurfaceMuted} />
          <Text style={styles.emptyTitle}>{total === 0 && activeFilterCount === 0 && !q ? 'Your catalog is empty' : 'No products match these filters'}</Text>
          <Text style={styles.emptySub}>
            {total === 0 && activeFilterCount === 0 && !q ? 'Tap the + button below to add your first product.' : 'Try adjusting your search or filters.'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={i => i.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 16 }} /> : null}
          renderItem={({ item }) => {
            const col = STATUS_COLORS[item.status] || theme.color.grey;
            return (
              <Pressable testID={`product-row-${item.id}`} onPress={() => (role === 'staff' ? setStockFor({ ...item, draft: item.stock_qty == null ? '' : String(item.stock_qty) }) : router.push(`/product/${item.id}`))} style={styles.row}>
                {item.image_urls?.[0] ? (
                  <Image source={{ uri: item.image_urls[0] }} style={styles.thumb} contentFit="cover" />
                ) : (
                  <View style={[styles.thumb, { backgroundColor: theme.color.surfaceTertiary, alignItems: 'center', justifyContent: 'center' }]}>
                    <Ionicons name="image-outline" size={22} color={theme.color.onSurfaceMuted} />
                  </View>
                )}
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text raw style={{ fontWeight: '600', fontSize: 15 }} numberOfLines={1}>{item.title}</Text>
                  <Text style={{ color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 }}>{money(item.price)} · MOQ {item.min_quantity}{item.stock_qty == null ? '' : ` · ${t(`${item.stock_qty} in stock`)}`}</Text>
                  <View style={[styles.badge, { backgroundColor: col.bg, marginTop: 6 }]}>
                    <Text style={{ color: col.fg, fontSize: 11, fontWeight: '700' }}>{item.status}</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
              </Pressable>
            );
          }}
        />
      )}

      {role === 'staff' ? null : (
        <Pressable testID="catalog-fab" accessibilityLabel="Add product" onPress={() => router.push('/product/new')} style={styles.fab}>
          <Ionicons name="add" size={28} color={theme.color.onBrand} />
        </Pressable>
      )}

      <Modal visible={!!stockFor} animationType="slide" transparent onRequestClose={() => setStockFor(null)}>
        <Pressable style={styles.modalBg} onPress={() => setStockFor(null)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <Text raw style={styles.sheetTitle}>{stockFor?.title}</Text>
            <FormField testID="staff-stock" label="Stock quantity (leave empty to not count)" keyboardType="number-pad" value={stockFor?.draft || ''} onChangeText={(draft) => setStockFor((s: any) => ({ ...s, draft }))} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
              {STATUS_OPTIONS.map(s => (
                <Pressable key={s} testID={`staff-status-${s}`} onPress={() => setStockFor((cur: any) => ({ ...cur, status: s }))} style={[styles.sheetChip, stockFor?.status === s && styles.sheetChipActive]}>
                  <Text style={[styles.sheetChipText, stockFor?.status === s && { color: theme.color.onBrand }]}>{s}</Text>
                </Pressable>
              ))}
            </View>
            <PrimaryButton testID="staff-stock-save" title="Save" onPress={saveStock} />
          </Pressable>
        </Pressable>
      </Modal>

      <Modal visible={filtersOpen} animationType="slide" transparent onRequestClose={() => setFiltersOpen(false)}>
        <Pressable style={styles.modalBg} onPress={() => setFiltersOpen(false)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.sheetTitle}>Filters</Text>

            <Text style={styles.sheetLabel}>Stock status</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
              {STOCK_STATUSES.map((s) => (
                <Pressable
                  key={s} testID={`filter-status-${s}`} onPress={() => setStockStatus(stockStatus === s ? null : s)}
                  style={[styles.sheetChip, stockStatus === s && styles.sheetChipActive]}
                >
                  <Text style={[styles.sheetChipText, stockStatus === s && { color: theme.color.onBrand }]}>{s}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.sheetLabel}>{`Price range (${currencySymbol().trim()})`}</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-min-price" placeholder="Min" keyboardType="decimal-pad" value={minPrice} onChangeText={setMinPrice} />
              </View>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-max-price" placeholder="Max" keyboardType="decimal-pad" value={maxPrice} onChangeText={setMaxPrice} />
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

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { paddingHorizontal: 20, paddingTop: 8 },
  title: { fontSize: 28, fontWeight: '700' },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.color.surfaceSecondary, paddingHorizontal: 12, height: 44, borderRadius: 12, borderWidth: 1, borderColor: theme.color.border },
  filterBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  filterDot: { position: 'absolute', top: 8, right: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: theme.color.brand },
  chipsWrap: { height: 64, justifyContent: 'center' },
  chip: { height: 36, paddingHorizontal: 14, borderRadius: 999, backgroundColor: theme.color.surfaceTertiary, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  chipActive: { backgroundColor: theme.color.brand },
  chipText: { color: theme.color.onSurface, fontSize: 13, fontWeight: '600' },
  resultCount: { color: theme.color.onSurfaceMuted, fontSize: 12, paddingHorizontal: 20, marginBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: theme.color.border },
  thumb: { width: 64, height: 64, borderRadius: 12 },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emptyTitle: { fontSize: 17, fontWeight: '700', marginTop: 12, textAlign: 'center' },
  emptySub: { color: theme.color.onSurfaceMuted, marginTop: 4, textAlign: 'center' },
  fab: { position: 'absolute', right: 20, bottom: 100, width: 56, height: 56, borderRadius: 28, backgroundColor: theme.color.brand, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: theme.color.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 },
  sheetTitle: { fontSize: 17, fontWeight: '700', marginBottom: 16 },
  sheetLabel: { fontSize: 13, fontWeight: '600', color: theme.color.onSurfaceMuted, marginBottom: 8 },
  sheetChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  sheetChipActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  sheetChipText: { fontSize: 12, fontWeight: '600', color: theme.color.onSurface },
  clearBtn: { paddingHorizontal: 18, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, alignItems: 'center', justifyContent: 'center' },
  clearBtnText: { color: theme.color.onSurfaceMuted, fontWeight: '600' },
}));
