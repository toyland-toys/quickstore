import React, { useCallback, useRef, useState } from 'react';
import { View, Pressable, FlatList, ActivityIndicator, Modal, ScrollView } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { adminApi, useAdmin } from '@/src/api/admin';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { SearchBar, ui } from '@/src/components/ui';
import { English } from '@/src/i18n';
import { download } from '@/src/utils/download';
import { notify, confirmAction } from '@/src/utils/alert';

const STATUS_FILTERS = ['pending', 'active', 'rejected', 'removed', 'all'] as const;
const PAGE_SIZE = 30;
type StatusFilter = typeof STATUS_FILTERS[number];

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

function mappingSteps(domain: string): string[] {
  return [
    `Make sure this GCP project can issue a certificate for ${domain} -- if it's the seller's first domain with us, verify ownership first via Google Search Console for the project that owns our Cloud Run services.`,
    `Run: gcloud run domain-mappings create --service=quickstore-frontend --domain=${domain} --region=us-central1`,
    'The command prints the exact DNS record(s) to add: a CNAME for a subdomain like www.example.com, or A/AAAA records for an apex domain like example.com. Send those to the seller (or add them yourself if you manage their DNS).',
    `Check progress anytime with: gcloud run domain-mappings describe --domain=${domain} --region=us-central1`,
    'Once its status shows Ready (DNS propagated + certificate issued -- can take minutes to ~24 hours), come back here and tap "Mark Active".',
    "Note: this records the mapping against the seller's account, but the storefront doesn't yet resolve automatically by domain -- that needs a separate app routing change. Check with engineering before telling the seller it's fully live.",
  ];
}

/** Admin review queue for Enterprise sellers' custom domain requests. The
 * actual DNS/Cloud Run mapping is a manual, per-domain process (see
 * mappingSteps above) -- this screen tracks the request and its outcome,
 * it doesn't perform the mapping itself. */
export default function AdminDomains() {
  useThemeMode();
  const router = useRouter();
  const role = useAdmin()?.role;
  const [filter, setFilter] = useState<StatusFilter>('pending');
  const [q, setQ] = useState('');
  const newest = useRef(0);
  const [requests, setRequests] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [infoFor, setInfoFor] = useState<any>(null);
  const [notesInput, setNotesInput] = useState('');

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
      const res: any = await adminApi(`/admin/domain-requests?${qsFor(f, 0)}`);
      if (mine !== newest.current) return; // a later search has already gone out
      setRequests(res.items);
      setTotal(res.total);
    } catch (e: any) {
      notify('Could not load domain requests', e.message);
    } finally { setLoading(false); }
  }, [qsFor]);

  useFocusEffect(useCallback(() => {
    const timer = setTimeout(() => load(filter), 200);
    return () => clearTimeout(timer);
  }, [load, filter]));

  const loadMore = async () => {
    if (loadingMore || requests.length >= total) return;
    setLoadingMore(true);
    try {
      const res: any = await adminApi(`/admin/domain-requests?${qsFor(filter, requests.length)}`);
      setRequests((cur) => [...cur, ...res.items]);
    } finally { setLoadingMore(false); }
  };

  const activate = (r: any) => {
    confirmAction(
      'Mark this domain Active?',
      `Only do this once ${r.domain} is actually mapped and showing Ready in Cloud Run -- this records it against the seller's account.`,
      { text: 'Mark Active', onPress: async () => {
        setBusyId(r.id);
        try {
          await adminApi(`/admin/domain-requests/${r.id}/activate`, { method: 'POST', body: { admin_notes: notesInput.trim() || null } });
          setNotesInput('');
          load(filter);
        } catch (e: any) {
          notify('Could not activate', e.message);
        } finally { setBusyId(null); }
      } },
    );
  };

  const reject = (r: any) => {
    confirmAction(
      'Reject this request?',
      `This tells ${r.seller_mobile_number || r.seller_id} their request for ${r.domain} was declined.`,
      { text: 'Reject', style: 'destructive', onPress: async () => {
        setBusyId(r.id);
        try {
          await adminApi(`/admin/domain-requests/${r.id}/reject`, { method: 'POST', body: { admin_notes: notesInput.trim() || null } });
          setNotesInput('');
          load(filter);
        } catch (e: any) {
          notify('Could not reject', e.message);
        } finally { setBusyId(null); }
      } },
    );
  };

  const remove = (r: any) => {
    confirmAction(
      'Remove this mapping?',
      `This marks ${r.domain} as removed and clears it from the seller's account. You'll still need to delete the Cloud Run domain mapping yourself if you no longer want it live.`,
      { text: 'Remove', style: 'destructive', onPress: async () => {
        setBusyId(r.id);
        try {
          await adminApi(`/admin/domain-requests/${r.id}/remove`, { method: 'POST', body: {} });
          load(filter);
        } catch (e: any) {
          notify('Could not remove', e.message);
        } finally { setBusyId(null); }
      } },
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="admin-domains-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Custom Domains</Text>
        {role === 'support' ? <View style={{ width: 26 }} /> : <Pressable testID="admin-domains-download" hitSlop={8} onPress={() => download(() => adminApi('/admin/exports', { method: 'POST', body: { kind: 'domains' } }))}><Text style={ui.link}>Excel</Text></Pressable>}
      </View>

      <View style={{ flexDirection: 'row', paddingHorizontal: 16, marginBottom: 12 }}>
        <English><SearchBar testID="admin-domains-search" value={q} onChange={setQ} placeholder="Domain, mobile, handle or shop" /></English>
      </View>

      <View style={styles.filterRow}>
        {STATUS_FILTERS.map((f) => (
          <Pressable key={f} testID={`admin-domains-filter-${f}`} onPress={() => setFilter(f)} style={[styles.filterChip, filter === f && styles.filterChipActive]}>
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
          ListEmptyComponent={<Text style={styles.empty}>No {filter === 'all' ? '' : filter} domain requests.</Text>}
          onEndReachedThreshold={0.4}
          onEndReached={loadMore}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 16 }} /> : null}
          renderItem={({ item }) => (
            <View style={styles.card} testID={`domain-request-${item.id}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={styles.domain}>{item.domain}</Text>
                {item.status === 'pending' ? (
                  <Pressable testID={`domain-info-${item.id}`} onPress={() => setInfoFor(item)}>
                    <Ionicons name="information-circle-outline" size={22} color={theme.color.brand} />
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.sellerLine}>{item.seller_mobile_number || item.seller_id}{item.seller_handle ? ` · @${item.seller_handle}` : ''}</Text>
              {item.note ? <Text style={styles.note}>Seller note: {item.note}</Text> : null}
              {item.admin_notes ? <Text style={styles.note}>Admin note: {item.admin_notes}</Text> : null}
              <Text style={styles.time}>{item.status} · {timeAgo(item.created_at)}</Text>

              {item.status === 'pending' ? (
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                  <Pressable testID={`activate-${item.id}`} style={[styles.actionBtn, styles.approveBtn, busyId === item.id && { opacity: 0.6 }]} onPress={() => activate(item)} disabled={busyId !== null}>
                    <Text style={styles.approveBtnText}>Mark Active</Text>
                  </Pressable>
                  <Pressable testID={`reject-${item.id}`} style={[styles.actionBtn, styles.rejectBtn, busyId === item.id && { opacity: 0.6 }]} onPress={() => reject(item)} disabled={busyId !== null}>
                    <Text style={styles.rejectBtnText}>Reject</Text>
                  </Pressable>
                </View>
              ) : null}
              {item.status === 'active' ? (
                <Pressable testID={`remove-${item.id}`} style={[styles.actionBtn, styles.rejectBtn, { marginTop: 10 }, busyId === item.id && { opacity: 0.6 }]} onPress={() => remove(item)} disabled={busyId !== null}>
                  <Text style={styles.rejectBtnText}>Remove mapping</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        />
      )}

      <Modal visible={!!infoFor} animationType="slide" onRequestClose={() => setInfoFor(null)}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <View style={styles.header}>
            <Pressable testID="domain-info-close" onPress={() => setInfoFor(null)}>
              <Ionicons name="close" size={26} color={theme.color.onSurface} />
            </Pressable>
            <Text style={styles.title}>How to map this domain</Text>
            <View style={{ width: 26 }} />
          </View>
          <ScrollView contentContainerStyle={{ padding: 20 }}>
            {infoFor ? (
              <>
                <Text style={styles.infoDomain}>{infoFor.domain}</Text>
                {mappingSteps(infoFor.domain).map((step, i) => (
                  <View key={i} style={styles.stepRow}>
                    <Text style={styles.stepNumber}>{i + 1}</Text>
                    <Text style={styles.stepText} selectable>{step}</Text>
                  </View>
                ))}
                <View style={{ height: 16 }} />
                <FormField
                  testID="domain-admin-notes-input" label="Admin note (optional, shown to the seller)"
                  value={notesInput} onChangeText={setNotesInput} placeholder="e.g. mapped on 2026-01-05"
                />
                <PrimaryButton testID="domain-info-mark-active" title="Mark Active" onPress={() => { setInfoFor(null); activate(infoFor); }} />
              </>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  filterRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, marginBottom: 8, flexWrap: 'wrap' },
  filterChip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  filterChipActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  filterChipText: { fontSize: 12, fontWeight: '600', color: theme.color.onSurface },
  filterChipTextActive: { color: theme.color.onBrand },
  empty: { textAlign: 'center', color: theme.color.onSurfaceMuted, marginTop: 40 },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  domain: { fontSize: 15, fontWeight: '700' },
  sellerLine: { fontSize: 13, color: theme.color.onSurface, marginTop: 4 },
  note: { fontSize: 12, color: theme.color.onSurfaceMuted, marginTop: 4, fontStyle: 'italic' },
  time: { fontSize: 11, color: theme.color.onSurfaceMuted, marginTop: 4, textTransform: 'capitalize' },
  actionBtn: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  approveBtn: { backgroundColor: theme.color.brand },
  approveBtnText: { color: theme.color.onBrand, fontWeight: '700', fontSize: 13 },
  rejectBtn: { borderWidth: 1, borderColor: theme.color.error },
  rejectBtnText: { color: theme.color.error, fontWeight: '700', fontSize: 13 },
  infoDomain: { fontSize: 16, fontWeight: '700', marginBottom: 16 },
  stepRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  stepNumber: { width: 22, height: 22, borderRadius: 11, backgroundColor: theme.color.brandTertiary, color: theme.color.brand, textAlign: 'center', fontSize: 12, fontWeight: '700', lineHeight: 22 },
  stepText: { flex: 1, fontSize: 13, color: theme.color.onSurface, lineHeight: 19 },
}));
