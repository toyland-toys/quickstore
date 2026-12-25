import React, { useCallback, useState } from 'react';
import { View, Pressable, FlatList, ActivityIndicator, TextInput, KeyboardAvoidingView, Platform } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { SearchBar } from '@/src/components/ui';
import { English } from '@/src/i18n';
import { notify, confirmAction } from '@/src/utils/alert';

const PAGE_SIZE = 30;
type AudienceType = 'all' | 'plan' | 'sellers';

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

/** Admin broadcast composer + send history. A "critical" message shows as
 * a banner at the top of the seller's home screen until dismissed; both
 * priorities always appear in the seller's Notifications screen. See
 * backend server.py's "Notifications" section. */
export default function AdminNotifications() {
  useThemeMode();
  const router = useRouter();
  const [historyQuery, setHistoryQuery] = useState('');
  const [planKeys, setPlanKeys] = useState<string[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sending, setSending] = useState(false);

  const [text, setText] = useState('');
  const [priority, setPriority] = useState<'standard' | 'critical'>('standard');
  const [audienceType, setAudienceType] = useState<AudienceType>('all');
  const [audiencePlan, setAudiencePlan] = useState('standard');
  const [sellerQuery, setSellerQuery] = useState('');
  const [sellerResults, setSellerResults] = useState<any[]>([]);
  const [searchingSellers, setSearchingSellers] = useState(false);
  const [selectedSellers, setSelectedSellers] = useState<Record<string, any>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res: any = await adminApi(`/admin/notifications?q=${encodeURIComponent(historyQuery.trim())}&limit=${PAGE_SIZE}&offset=0`);
      setHistory(res.items);
      setHistoryTotal(res.total);
    } catch (e: any) {
      notify('Could not load notification history', e.message);
    } finally { setLoading(false); }
  }, [historyQuery]);

  useFocusEffect(useCallback(() => {
    const timer = setTimeout(load, 200);
    return () => clearTimeout(timer);
  }, [load]));

  useFocusEffect(useCallback(() => {
    adminApi('/admin/plans').then((plans: any) => setPlanKeys(Object.keys(plans))).catch(() => {});
  }, []));

  const loadMore = async () => {
    if (loadingMore || history.length >= historyTotal) return;
    setLoadingMore(true);
    try {
      const res: any = await adminApi(`/admin/notifications?q=${encodeURIComponent(historyQuery.trim())}&limit=${PAGE_SIZE}&offset=${history.length}`);
      setHistory((cur) => [...cur, ...res.items]);
    } finally { setLoadingMore(false); }
  };

  const searchSellers = async () => {
    if (!sellerQuery.trim()) return;
    setSearchingSellers(true);
    try {
      const res: any = await adminApi(`/admin/sellers?q=${encodeURIComponent(sellerQuery.trim())}&limit=20`);
      setSellerResults(res.sellers);
    } catch (e: any) {
      notify('Could not search sellers', e.message);
    } finally { setSearchingSellers(false); }
  };

  const toggleSeller = (seller: any) => {
    setSelectedSellers((cur) => {
      const next = { ...cur };
      if (next[seller.id]) delete next[seller.id];
      else next[seller.id] = seller;
      return next;
    });
  };

  const send = async () => {
    if (!text.trim()) { notify('Missing info', 'Enter the message text'); return; }
    const body: any = { text: text.trim(), priority, audience_type: audienceType };
    if (audienceType === 'plan') body.audience_plan = audiencePlan;
    if (audienceType === 'sellers') {
      const ids = Object.keys(selectedSellers);
      if (ids.length === 0) { notify('Missing info', 'Select at least one seller'); return; }
      body.audience_seller_ids = ids;
    }
    confirmAction(
      'Send this notification?',
      priority === 'critical'
        ? 'This will show as a banner at the top of the app until each seller dismisses it.'
        : 'This will appear in sellers\u2019 Notifications screen.',
      { text: 'Send', onPress: async () => {
        setSending(true);
        try {
          const res: any = await adminApi('/admin/notifications', { method: 'POST', body });
          notify('Sent', `Delivered to ${res.recipient_count} seller${res.recipient_count === 1 ? '' : 's'}.`);
          setText('');
          setSelectedSellers({});
          setSellerResults([]);
          setSellerQuery('');
          load();
        } catch (e: any) {
          notify('Could not send', e.message);
        } finally { setSending(false); }
      } },
    );
  };

  const retract = (n: any) => {
    confirmAction(
      'Retract this notification?',
      'Sellers who already loaded it may still have seen it, but it stops showing to anyone else.',
      { text: 'Retract', style: 'destructive', onPress: async () => {
        try {
          await adminApi(`/admin/notifications/${n.id}`, { method: 'DELETE' });
          load();
        } catch (e: any) {
          notify('Could not retract', e.message);
        }
      } },
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable testID="admin-notifications-back" onPress={() => router.back()}>
            <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
          </Pressable>
          <Text style={styles.title}>Notifications</Text>
          <View style={{ width: 26 }} />
        </View>

        <FlatList
          data={history}
          keyExtractor={(n) => n.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 16 }} /> : null}
          ListHeaderComponent={
            <View style={{ marginBottom: 20 }}>
              <Text style={styles.sectionTitle}>Send a note</Text>

              <Text style={styles.label}>Audience</Text>
              <View style={styles.chipRow}>
                {(['all', 'plan', 'sellers'] as AudienceType[]).map((t) => (
                  <Pressable key={t} testID={`audience-${t}`} onPress={() => setAudienceType(t)} style={[styles.chip, audienceType === t && styles.chipActive]}>
                    <Text style={[styles.chipText, audienceType === t && styles.chipTextActive]}>
                      {t === 'all' ? 'All sellers' : t === 'plan' ? 'By plan' : 'Selected sellers'}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {audienceType === 'plan' ? (
                <View style={[styles.chipRow, { marginTop: 8 }]}>
                  {planKeys.map((p) => (
                    <Pressable key={p} testID={`audience-plan-${p}`} onPress={() => setAudiencePlan(p)} style={[styles.chip, audiencePlan === p && styles.chipActive]}>
                      <Text style={[styles.chipText, audiencePlan === p && styles.chipTextActive]}>{p}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {audienceType === 'sellers' ? (
                <View style={{ marginTop: 8 }}>
                  <View style={styles.searchRow}>
                    <TextInput
                      testID="seller-search-input" style={styles.searchInput} placeholder="Search mobile, handle, or shop name"
                      value={sellerQuery} onChangeText={setSellerQuery} onSubmitEditing={searchSellers} returnKeyType="search"
                    />
                    <Pressable testID="seller-search-btn" onPress={searchSellers} disabled={searchingSellers}>
                      {searchingSellers ? <ActivityIndicator color={theme.color.brand} /> : <Ionicons name="search" size={18} color={theme.color.brand} />}
                    </Pressable>
                  </View>
                  {sellerResults.map((s) => (
                    <Pressable key={s.id} testID={`seller-pick-${s.id}`} onPress={() => toggleSeller(s)} style={styles.sellerRow}>
                      <Ionicons name={selectedSellers[s.id] ? 'checkbox' : 'square-outline'} size={18} color={theme.color.brand} />
                      <Text style={styles.sellerRowText}>{s.mobile_number}{s.handle ? ` · @${s.handle}` : ''}</Text>
                    </Pressable>
                  ))}
                  {Object.keys(selectedSellers).length > 0 ? (
                    <Text style={styles.helper}>{Object.keys(selectedSellers).length} selected</Text>
                  ) : null}
                </View>
              ) : null}

              <View style={{ height: 14 }} />
              <Text style={styles.label}>Priority</Text>
              <View style={styles.chipRow}>
                <Pressable testID="priority-standard" onPress={() => setPriority('standard')} style={[styles.chip, priority === 'standard' && styles.chipActive]}>
                  <Text style={[styles.chipText, priority === 'standard' && styles.chipTextActive]}>Standard</Text>
                </Pressable>
                <Pressable testID="priority-critical" onPress={() => setPriority('critical')} style={[styles.chip, priority === 'critical' && styles.chipCriticalActive]}>
                  <Text style={[styles.chipText, priority === 'critical' && styles.chipTextActive]}>Critical</Text>
                </Pressable>
              </View>
              {priority === 'critical' ? (
                <Text style={styles.helper}>Shows as a banner at the top of the app until the seller closes it.</Text>
              ) : null}

              <View style={{ height: 14 }} />
              <FormField
                testID="notification-text-input" label="Message" value={text} onChangeText={setText}
                placeholder="e.g. We're adding a new payment option next week"
                multiline numberOfLines={3} style={{ height: 90, textAlignVertical: 'top', paddingTop: 12 }}
              />
              <PrimaryButton testID="notification-send-btn" title="Send" onPress={send} loading={sending} />

              <View style={{ height: 24 }} />
              <Text style={styles.sectionTitle}>Sent</Text>
              <View style={{ flexDirection: 'row' }}><English><SearchBar testID="admin-notifications-search" value={historyQuery} onChange={setHistoryQuery} placeholder="Search what you sent" /></English></View>
              {loading ? <ActivityIndicator color={theme.color.brand} style={{ marginTop: 10 }} /> : history.length === 0 ? <Text style={[styles.helper, { marginTop: 14 }]}>{historyQuery ? 'Nothing matches.' : 'Nothing sent yet.'}</Text> : null}
            </View>
          }
          renderItem={({ item }) => (
            <View style={[styles.card, item.active === false && { opacity: 0.5 }]} testID={`notification-${item.id}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <View style={[styles.priorityPill, item.priority === 'critical' ? styles.priorityCritical : styles.priorityStandard]}>
                  <Text style={styles.priorityPillText}>{item.priority}</Text>
                </View>
                <Text style={styles.time}>{timeAgo(item.created_at)}</Text>
              </View>
              <Text style={styles.messageText}>{item.text}</Text>
              <Text style={styles.audienceLine}>
                {item.audience_type === 'all' ? 'All sellers' : item.audience_type === 'plan' ? `Plan: ${item.audience_plan}` : `${item.audience_seller_ids.length} selected seller(s)`}
                {' · '}{item.read_count}/{item.recipient_count} read
                {item.active === false ? ' · Retracted' : ''}
              </Text>
              {item.active !== false ? (
                <Pressable testID={`notification-retract-${item.id}`} onPress={() => retract(item)} style={{ marginTop: 8 }}>
                  <Text style={styles.retractLink}>Retract</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  sectionTitle: { fontSize: 15, fontWeight: '700', marginBottom: 10 },
  label: { fontSize: 12, fontWeight: '600', color: theme.color.onSurfaceMuted, marginBottom: 6 },
  helper: { fontSize: 11, color: theme.color.onSurfaceMuted, marginTop: 6 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  chipActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  chipCriticalActive: { backgroundColor: theme.color.error, borderColor: theme.color.error },
  chipText: { fontSize: 12, fontWeight: '600', color: theme.color.onSurface },
  chipTextActive: { color: theme.color.onBrand },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.color.surfaceSecondary, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: theme.color.border },
  searchInput: { flex: 1, fontSize: 14, color: theme.color.onSurface },
  sellerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  sellerRowText: { fontSize: 13, color: theme.color.onSurface },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  priorityPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  priorityCritical: { backgroundColor: theme.color.red.bg },
  priorityStandard: { backgroundColor: theme.color.brandTertiary },
  priorityPillText: { fontSize: 11, fontWeight: '700', textTransform: 'capitalize' },
  time: { fontSize: 11, color: theme.color.onSurfaceMuted },
  messageText: { fontSize: 14, color: theme.color.onSurface, marginTop: 8 },
  audienceLine: { fontSize: 11, color: theme.color.onSurfaceMuted, marginTop: 6 },
  retractLink: { color: theme.color.error, fontWeight: '600', fontSize: 12 },
}));
