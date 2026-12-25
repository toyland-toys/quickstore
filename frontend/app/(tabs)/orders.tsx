import React, { useState } from 'react';
import { View, Pressable, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Chips, PagedList, SearchBar, ui, usePagedList, when } from '@/src/components/ui';
import { Text } from '@/src/i18n';
import { money, currencySymbol, useRole } from '@/src/session';
import { ORDER_COLORS, NEXT_STEP, PAYMENT_LABEL, optionsText } from '@/src/orderStatus';
import { notify } from '@/src/utils/alert';
import { download } from '@/src/utils/download';

const TABS = ['', 'Pending', 'Accepted', 'Shipped', 'Delivered', 'Cancelled'].map(value => ({ value, label: value || 'All' }));
const PAYMENTS = [{ value: '', label: 'Any' }, ...Object.entries(PAYMENT_LABEL).map(([value, label]) => ({ value, label }))];
const NO_FILTERS = { min_total: '', max_total: '', date_from: '', date_to: '', payment: '' };

export default function Orders() {
  useThemeMode();
  const router = useRouter();
  const role = useRole();
  const [tab, setTab] = useState('Pending');
  const [q, setQ] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draft, setDraft] = useState(NO_FILTERS);
  const [filters, setFilters] = useState(NO_FILTERS);
  const set = (key: keyof typeof NO_FILTERS) => (value: string) => setDraft(d => ({ ...d, [key]: value }));

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ q: q.trim(), status: tab, ...filters })) if (value) params.set(key, value);
  const list = usePagedList(`/orders?${params}`, api);

  const advance = async (id: string, status: string) => {
    try {
      await api(`/orders/${id}/status`, { method: 'PUT', body: { status } });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e: any) {
      notify('Could not update order', e.message);
    }
    list.reload();
  };

  const applyFilters = () => { setFilters(draft); setFiltersOpen(false); };
  const clearFilters = () => { setDraft(NO_FILTERS); setFilters(NO_FILTERS); setFiltersOpen(false); };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={styles.title}>Orders</Text>
          {role === 'staff' ? null : (
            <Pressable testID="orders-download-btn" style={{ padding: 8 }} onPress={() => download(() => api('/exports', { method: 'POST', body: { kind: 'orders', date_from: filters.date_from || null, date_to: filters.date_to || null } }))}>
              <Text style={ui.link}>Download</Text>
            </Pressable>
          )}
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <SearchBar testID="orders-search" value={q} onChange={setQ} placeholder="Buyer, mobile, order number or product" />
          <Pressable testID="orders-filters-btn" accessibilityLabel="Filters" onPress={() => { setDraft(filters); setFiltersOpen(true); }} style={styles.filterBtn}>
            <Ionicons name="options-outline" size={20} color={theme.color.brand} />
            {Object.values(filters).some(Boolean) ? <View style={styles.filterDot} /> : null}
          </Pressable>
        </View>
        <Chips testID="orders-tab" options={TABS} value={tab} onChange={setTab} />
      </View>

      <PagedList
        list={list} noun="order"
        empty={q || Object.values(filters).some(Boolean) ? 'No orders match.' : 'No orders here yet.'}
        renderItem={(item) => {
          const next = NEXT_STEP[item.status];
          const color = ORDER_COLORS[item.status];
          return (
            <Pressable style={ui.card} testID={`order-card-${item.id}`} onPress={() => router.push({ pathname: '/order/[id]', params: { id: item.id } })}>
              <View style={ui.row}>
                <Text raw style={{ fontWeight: '700', fontSize: 15, flex: 1 }} numberOfLines={1}>{item.buyer_name}</Text>
                <Text raw style={{ color: theme.color.brand, fontWeight: '700' }}>{money(item.total, item.currency)}</Text>
              </View>
              <Text raw style={ui.sub}>{[item.order_no && `#${item.order_no}`, when(item.created_at), item.buyer_mobile].filter(Boolean).join(' · ')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 10 }}>
                <View style={[ui.pill, { backgroundColor: color.bg }]}><Text style={[ui.pillText, { color: color.fg }]}>{item.status}</Text></View>
                {item.payment_status !== 'unpaid' ? (
                  <View style={[ui.pill, { backgroundColor: (item.payment_status === 'paid' ? theme.color.green : theme.color.amber).bg }]}>
                    <Text style={[ui.pillText, { color: (item.payment_status === 'paid' ? theme.color.green : theme.color.amber).fg }]}>{PAYMENT_LABEL[item.payment_status]}</Text>
                  </View>
                ) : null}
                {item.channel === 'whatsapp' ? <View style={[ui.pill, { backgroundColor: theme.color.whatsapp.bg }]}><Text style={[ui.pillText, { color: theme.color.whatsapp.fg }]}>WhatsApp</Text></View> : null}
              </View>
              {item.items.slice(0, 3).map((it: any, i: number) => (
                <Text raw key={i} numberOfLines={1} style={{ fontSize: 13 }}>{it.quantity}× {it.title}{optionsText(it.options) ? ` (${optionsText(it.options)})` : ''}</Text>
              ))}
              {item.items.length > 3 ? <Text style={ui.sub}>{`and ${item.items.length - 3} more`}</Text> : null}
              {next ? (
                <Pressable testID={`advance-${item.id}`} style={[ui.btn, { marginTop: 12 }]} onPress={() => advance(item.id, next.status)}>
                  <Text style={ui.btnText}>{next.label}</Text>
                </Pressable>
              ) : null}
            </Pressable>
          );
        }}
      />

      <Modal visible={filtersOpen} animationType="slide" transparent onRequestClose={() => setFiltersOpen(false)}>
        <Pressable style={styles.modalBg} onPress={() => setFiltersOpen(false)}>
          <Pressable style={styles.sheet} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.sheetTitle}>Filters</Text>

            <Text style={styles.sheetLabel}>{`Order total (${currencySymbol().trim()})`}</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-min-total" placeholder="Min" keyboardType="decimal-pad" value={draft.min_total} onChangeText={set('min_total')} />
              </View>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-max-total" placeholder="Max" keyboardType="decimal-pad" value={draft.max_total} onChangeText={set('max_total')} />
              </View>
            </View>

            <Text style={styles.sheetLabel}>Date range (YYYY-MM-DD)</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-date-from" placeholder="From" value={draft.date_from} onChangeText={set('date_from')} />
              </View>
              <View style={{ flex: 1 }}>
                <FormField testID="filter-date-to" placeholder="To" value={draft.date_to} onChangeText={set('date_to')} />
              </View>
            </View>

            <Text style={styles.sheetLabel}>Payment</Text>
            <Chips testID="filter-payment" options={PAYMENTS} value={draft.payment} onChange={set('payment')} />

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 20 }}>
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
  header: { paddingHorizontal: 20, paddingTop: 8, gap: 12 },
  title: { fontSize: 28, fontWeight: '700' },
  filterBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  filterDot: { position: 'absolute', top: 8, right: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: theme.color.brand },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: theme.color.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 32 },
  sheetTitle: { fontSize: 17, fontWeight: '700', marginBottom: 16 },
  sheetLabel: { fontSize: 13, fontWeight: '600', color: theme.color.onSurfaceMuted, marginBottom: 8 },
  clearBtn: { paddingHorizontal: 18, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, alignItems: 'center', justifyContent: 'center' },
  clearBtnText: { color: theme.color.onSurfaceMuted, fontWeight: '600' },
}));
