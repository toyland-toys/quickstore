import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api, setAdminPin } from '@/src/api/client';
import { adminApi } from '@/src/api/admin';
import { MenuRow } from '@/src/components/ui';
import { English } from '@/src/i18n';

export default function Admin() {
  const router = useRouter();
  const [authed, setAuthed] = useState(false);
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<any>(null);

  const loadStats = useCallback(async () => {
    try {
      setStats(await adminApi('/admin/stats'));
    } catch {}
  }, []);

  useFocusEffect(useCallback(() => { if (authed) loadStats(); }, [authed, loadStats]));

  const login = async () => {
    setErr(null);
    try {
      setLoading(true);
      await api('/admin/login', { method: 'POST', auth: false, body: { pin } });
      await setAdminPin(pin);
      setAuthed(true);
      await loadStats();
    } catch (e: any) {
      setErr(e.message);
    } finally { setLoading(false); }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable testID="admin-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
          <Text style={styles.title}>Admin</Text>
          <View style={{ width: 26 }} />
        </View>

        {!authed ? (
          <View style={{ padding: 20 }}>
            <Text style={styles.heading}>Enter admin PIN</Text>
            <Text style={styles.helper}>Default PIN is <Text style={{ fontWeight: '700' }}>0000</Text>. Change it from Settings after first login.</Text>
            <FormField testID="admin-pin-input" label="Admin PIN" placeholder="0000" keyboardType="number-pad" secureTextEntry value={pin} onChangeText={setPin} error={err || undefined} />
            <PrimaryButton testID="admin-login-btn" title="Unlock" onPress={login} loading={loading} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
            {!stats ? (
              <ActivityIndicator color={theme.color.brand} style={{ marginVertical: 20 }} />
            ) : (
              <>
                <View style={styles.statsGrid}>
                  <StatCard label="Total sellers" value={stats.total_sellers} onPress={() => router.push('/admin-sellers')} />
                  <StatCard label="New (7 days)" value={stats.new_sellers_last_7_days} />
                  <StatCard label="Products" value={stats.total_products} />
                  <StatCard label="Orders" value={stats.total_orders} />
                  <StatCard label="Suspended" value={stats.suspended_sellers} onPress={() => router.push({ pathname: '/admin-sellers', params: { suspended: '1' } })} />
                  <StatCard label="Est. MRR" value={`₹${stats.estimated_mrr_inr.toLocaleString('en-IN')}`} />
                  <StatCard
                    label="Expiring in 30 days" value={stats.expiring_within_30_days} warn={stats.expiring_within_30_days > 0}
                    onPress={() => router.push({ pathname: '/admin-sellers', params: { expiring_within_days: '30' } })}
                  />
                  <StatCard
                    label="Pending payments" value={stats.pending_payment_requests} warn={stats.pending_payment_requests > 0}
                    onPress={() => router.push('/admin-payments')}
                  />
                  <StatCard
                    label="Pending domains" value={stats.pending_domain_requests} warn={stats.pending_domain_requests > 0}
                    onPress={() => router.push('/admin-domains')}
                  />
                  <StatCard label="Active custom domains" value={stats.active_custom_domains} />
                </View>

                <Text style={styles.section}>Sellers by plan</Text>
                <View style={styles.planListCard}>
                  {Object.entries(stats.sellers_by_plan as Record<string, number>).map(([plan, count], i, arr) => (
                    <Pressable
                      key={plan} testID={`admin-plan-count-${plan}`}
                      onPress={() => router.push({ pathname: '/admin-sellers', params: { plan } })}
                      style={[styles.planRow, i < arr.length - 1 && styles.planRowDivider]}
                    >
                      <Text style={styles.planRowLabel}>{plan.charAt(0).toUpperCase() + plan.slice(1)}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.planRowValue}>{count}</Text>
                        <Ionicons name="chevron-forward" size={16} color={theme.color.onSurfaceMuted} />
                      </View>
                    </Pressable>
                  ))}
                </View>
              </>
            )}

            <Text style={styles.section}>Manage</Text>
            <English>
              <MenuRow testID="admin-revenue-btn" icon="cash-outline" title="Revenue" sub="Money received, by month and currency" onPress={() => router.push('/admin-revenue')} />
              <MenuRow testID="admin-activity-btn" icon="time-outline" title="Activity log" sub="Every change made in this panel, and from where" onPress={() => router.push('/admin-activity')} />
            </English>
            <View style={{ height: 2 }} />
            <Pressable testID="admin-notifications-btn" onPress={() => router.push('/admin-notifications')} style={styles.card}>
              <Ionicons name="megaphone-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Notifications</Text>
                <Text style={styles.cardSub}>Send a note to all, a plan, or selected sellers</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
            <View style={{ height: 12 }} />
            <Pressable testID="admin-manage-sellers-btn" onPress={() => router.push('/admin-sellers')} style={styles.card}>
              <Ionicons name="people-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Manage sellers</Text>
                <Text style={styles.cardSub}>Search sellers, change plans, extend trials, suspend, or delete</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
            <View style={{ height: 12 }} />
            <Pressable testID="admin-plans-btn" onPress={() => router.push('/admin-plans')} style={styles.card}>
              <Ionicons name="layers-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Plans</Text>
                <Text style={styles.cardSub}>Edit pricing, limits, free trial length, or add a new plan</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
            <View style={{ height: 12 }} />
            <Pressable testID="admin-coupons-btn" onPress={() => router.push('/admin-coupons')} style={styles.card}>
              <Ionicons name="pricetag-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Coupons</Text>
                <Text style={styles.cardSub}>Create discount codes for UPI and Stripe payments</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
            <View style={{ height: 12 }} />
            <Pressable testID="admin-domains-btn" onPress={() => router.push('/admin-domains')} style={styles.card}>
              <Ionicons name="globe-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Custom domains</Text>
                <Text style={styles.cardSub}>Review Enterprise sellers&apos; domain mapping requests</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
            <View style={{ height: 12 }} />
            <Pressable testID="admin-payment-settings-btn" onPress={() => router.push('/admin-payment-settings')} style={styles.card}>
              <Ionicons name="card-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Payment settings</Text>
                <Text style={styles.cardSub}>Set your UPI ID/QR code and Stripe keys</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
            <View style={{ height: 12 }} />
            <Pressable testID="admin-payments-btn" onPress={() => router.push('/admin-payments')} style={styles.card}>
              <Ionicons name="cash-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Payment requests</Text>
                <Text style={styles.cardSub}>Review and approve UPI payments submitted by sellers</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
            <View style={{ height: 12 }} />
            <Pressable testID="admin-settings-btn" onPress={() => router.push('/admin-settings')} style={styles.card}>
              <Ionicons name="settings-outline" size={22} color={theme.color.brand} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.cardTitle}>Settings</Text>
                <Text style={styles.cardSub}>SMS OTP provider and the admin PIN</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
            </Pressable>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function StatCard({ label, value, onPress, warn }: { label: string; value: string | number; onPress?: () => void; warn?: boolean }) {
  const content = (
    <>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, warn && { color: theme.color.error }]}>{value}</Text>
    </>
  );
  if (onPress) {
    return <Pressable testID={`admin-stat-${label}`} onPress={onPress} style={styles.statCard}>{content}</Pressable>;
  }
  return <View style={styles.statCard}>{content}</View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  heading: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 13, marginBottom: 16 },
  section: { fontSize: 14, fontWeight: '700', marginTop: 24, marginBottom: 12 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statCard: { width: '47%', backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border },
  statLabel: { color: theme.color.onSurfaceMuted, fontSize: 12 },
  statValue: { fontSize: 22, fontWeight: '700', marginTop: 4 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  planListCard: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border, paddingHorizontal: 16 },
  planRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
  planRowDivider: { borderBottomWidth: 1, borderBottomColor: theme.color.border },
  planRowLabel: { fontSize: 14, color: theme.color.onSurface, fontWeight: '600' },
  planRowValue: { fontSize: 14, color: theme.color.onSurfaceMuted, fontWeight: '700' },
});
