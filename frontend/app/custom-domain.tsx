import React, { useCallback, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { PLAN_TITLE } from '@/src/config';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { notify, confirmAction } from '@/src/utils/alert';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending review',
  active: 'Live',
  rejected: 'Rejected',
  removed: 'Removed',
};
const STATUS_COLOR: Record<string, string> = {
  get pending() { return theme.color.warning; },
  get active() { return theme.color.success; },
  get rejected() { return theme.color.error; },
  get removed() { return theme.color.onSurfaceMuted; },
};

/** Enterprise-only: lets a seller ask to map their own domain (e.g.
 * www.zeetoys.com) onto their storefront. There's no self-serve DNS/SSL
 * automation here -- an admin does the actual mapping (see
 * app/admin-domains.tsx) and marks this request Active once it's live. */
export default function CustomDomain() {
  useThemeMode();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [entitled, setEntitled] = useState(true);
  const [requests, setRequests] = useState<any[]>([]);
  const [domainInput, setDomainInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [me, mine]: any = await Promise.all([api('/me'), api('/domain-requests/mine')]);
      setEntitled((me.subscription?.extras || []).includes('custom_domain'));
      setRequests(mine);
    } catch (e: any) {
      notify('Could not load', e.message);
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const hasOpenRequest = requests.some((r) => r.status === 'pending' || r.status === 'active');

  const submit = async () => {
    if (!domainInput.trim()) { notify('Missing info', 'Enter the domain you want to map, e.g. www.zeetoys.com'); return; }
    setSubmitting(true);
    try {
      await api('/domain-requests', { method: 'POST', body: { domain: domainInput.trim(), note: noteInput.trim() || null } });
      setDomainInput('');
      setNoteInput('');
      load();
    } catch (e: any) {
      notify('Could not submit request', e.message);
    } finally { setSubmitting(false); }
  };

  const cancel = (r: any) => {
    confirmAction(
      'Cancel this request?',
      `This withdraws your request for ${r.domain}.`,
      { text: 'Cancel request', style: 'destructive', onPress: async () => {
        setCancellingId(r.id);
        try {
          await api(`/domain-requests/${r.id}`, { method: 'DELETE' });
          load();
        } catch (e: any) {
          notify('Could not cancel', e.message);
        } finally { setCancellingId(null); }
      } },
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.color.brand} /></View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="custom-domain-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Custom Domain</Text>
        <View style={{ width: 26 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
        {!entitled ? (
          <View style={styles.upsellCard}>
            <Ionicons name="globe-outline" size={28} color={theme.color.brand} />
            <Text style={styles.upsellTitle}>Enterprise feature</Text>
            <Text style={styles.upsellText}>
              Mapping your own domain (e.g. www.zeetoys.com) instead of a NowSell handle is available on the
              Enterprise plan.
            </Text>
            <PrimaryButton testID="custom-domain-upgrade" title={PLAN_TITLE} onPress={() => router.push('/plans-billing')} />
          </View>
        ) : (
          <>
            {requests.map((r) => (
              <View key={r.id} style={styles.card} testID={`domain-request-${r.id}`}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.domain}>{r.domain}</Text>
                  <Text style={[styles.statusPill, { color: STATUS_COLOR[r.status] }]}>{STATUS_LABEL[r.status] || r.status}</Text>
                </View>
                {r.status === 'pending' ? (
                  <Text style={styles.cardSub}>We&apos;ll review this and set it up manually -- this can take a day or two.</Text>
                ) : null}
                {r.status === 'active' ? (
                  <Text style={styles.cardSub}>Your domain is mapped. Contact support if it stops working.</Text>
                ) : null}
                {r.admin_notes ? <Text style={styles.cardNote}>Note from support: {r.admin_notes}</Text> : null}
                {r.status === 'pending' ? (
                  <Pressable testID={`domain-request-cancel-${r.id}`} onPress={() => cancel(r)} disabled={cancellingId === r.id} style={{ marginTop: 10 }}>
                    <Text style={styles.cancelLink}>{cancellingId === r.id ? 'Cancelling…' : 'Cancel request'}</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}

            {!hasOpenRequest ? (
              <>
                <Text style={styles.sectionTitle}>Request a domain</Text>
                <Text style={styles.helper}>
                  Enter the domain you own and want to use for your storefront. We&apos;ll be in touch with the DNS
                  records to add at your domain provider.
                </Text>
                <FormField
                  testID="custom-domain-input" label="Domain" placeholder="www.zeetoys.com"
                  value={domainInput} onChangeText={setDomainInput} autoCapitalize="none"
                />
                <FormField
                  testID="custom-domain-note-input" label="Note (optional)" placeholder="Anything we should know"
                  value={noteInput} onChangeText={setNoteInput}
                />
                <PrimaryButton testID="custom-domain-submit" title="Submit request" onPress={submit} loading={submitting} />
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  upsellCard: { alignItems: 'center', padding: 24, gap: 10, backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border },
  upsellTitle: { fontSize: 16, fontWeight: '700' },
  upsellText: { color: theme.color.onSurfaceMuted, fontSize: 13, textAlign: 'center', marginBottom: 8 },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  domain: { fontSize: 15, fontWeight: '700' },
  statusPill: { fontSize: 12, fontWeight: '700' },
  cardSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 4 },
  cardNote: { color: theme.color.onSurface, fontSize: 12, marginTop: 6, fontStyle: 'italic' },
  cancelLink: { color: theme.color.error, fontWeight: '600', fontSize: 12 },
  sectionTitle: { fontSize: 14, fontWeight: '700', marginBottom: 6, marginTop: 8 },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 12, marginBottom: 14 },
}));
