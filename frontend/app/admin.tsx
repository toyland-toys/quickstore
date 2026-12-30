import React, { useCallback, useState } from 'react';
import { View, Pressable, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { adminApi, adminSignIn, adminSignOut, useAdmin } from '@/src/api/admin';
import { MenuRow, ThemeButton } from '@/src/components/ui';
import { English } from '@/src/i18n';

export default function Admin() {
  useThemeMode();
  const router = useRouter();
  const who = useAdmin();
  const authed = !!who;
  const support = who?.role === 'support';
  const [name, setName] = useState('');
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
      await adminSignIn(name, pin);
      setPin('');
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <ThemeButton />
            {authed ? <Pressable testID="admin-sign-out" hitSlop={8} onPress={() => { setStats(null); adminSignOut(); }}><Text style={{ color: theme.color.brand, fontWeight: '700' }}>Sign out</Text></Pressable> : null}
          </View>
        </View>

        {!authed ? (
          <View style={{ padding: 20 }}>
            <Text style={styles.heading}>Admin sign in</Text>
            <Text style={styles.helper}>Enter the name and PIN the owner gave you. If you are the owner, leave the name empty.</Text>
            <FormField testID="admin-name-input" label="Name" placeholder="Leave empty if you are the owner" autoCapitalize="words" autoCorrect={false} value={name} onChangeText={setName} />
            <FormField testID="admin-pin-input" label="PIN" onSubmitEditing={login} keyboardType="number-pad" secureTextEntry value={pin} onChangeText={setPin} error={err || undefined} />
            <PrimaryButton testID="admin-login-btn" title="Sign in" onPress={login} loading={loading} />
          </View>
        ) : (
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
            <Text testID="admin-who" style={styles.helper}>Signed in as {who.name}</Text>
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
                  {Platform.OS !== 'web' || support ? null : <StatCard label="Est. MRR" value={`₹${(stats.estimated_mrr_inr || 0).toLocaleString('en-IN')}`} />}
                  <StatCard label="Plan ended" value={stats.plan_ended} onPress={() => router.push({ pathname: '/admin-sellers', params: { ended_days: '0' } })} />
                  <StatCard label="Paused shops" value={stats.paused_shops} onPress={() => router.push({ pathname: '/admin-sellers', params: { paused: '1' } })} />
                  <StatCard
                    label="Expiring in 30 days" value={stats.expiring_within_30_days} warn={stats.expiring_within_30_days > 0}
                    onPress={() => router.push({ pathname: '/admin-sellers', params: { expiring_within_days: '30' } })}
                  />
                  {Platform.OS !== 'web' || support ? null : (
                  <StatCard
                    label="Pending payments" value={stats.pending_payment_requests} warn={stats.pending_payment_requests > 0}
                    onPress={() => router.push('/admin-payments')}
                  />
                  )}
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
              <MenuRow testID="admin-manage-sellers-btn" icon="people-outline" title={support ? 'Sellers' : 'Manage sellers'} sub={support ? 'Find a seller, see their shop, or reset their PIN' : Platform.OS === 'web' ? 'Search sellers, change plans, extend trials, pause or suspend' : 'Search sellers, pause or suspend'} onPress={() => router.push('/admin-sellers')} />
              <MenuRow testID="admin-domains-btn" icon="globe-outline" title="Custom domains" sub="Review Enterprise sellers' domain mapping requests" onPress={() => router.push('/admin-domains')} />
              {support ? null : (
                <>
                  <MenuRow testID="admin-shops-btn" icon="storefront-outline" title="Prepared shops" sub="Fill in a shop before its seller joins, then hand it over" onPress={() => router.push('/admin-shops')} />
                  {Platform.OS === 'web' ? <MenuRow testID="admin-payments-btn" icon="cash-outline" title="Payment requests" sub="Review and approve UPI payments submitted by sellers" onPress={() => router.push('/admin-payments')} /> : null}
                  {Platform.OS === 'web' ? <MenuRow testID="admin-revenue-btn" icon="bar-chart-outline" title="Revenue" sub="Money received, by month and currency" onPress={() => router.push('/admin-revenue')} /> : null}
                  <MenuRow testID="admin-notifications-btn" icon="megaphone-outline" title="Notifications" sub="Send a note to all, a plan, or selected sellers" onPress={() => router.push('/admin-notifications')} />
                  {Platform.OS === 'web' ? <MenuRow testID="admin-plans-btn" icon="layers-outline" title="Plans" sub="Edit pricing, limits, free trial length, or add a new plan" onPress={() => router.push('/admin-plans')} /> : null}
                  {Platform.OS === 'web' ? <MenuRow testID="admin-coupons-btn" icon="pricetag-outline" title="Coupons" sub="Create discount codes for UPI and Stripe payments" onPress={() => router.push('/admin-coupons')} /> : null}
                  <MenuRow testID="admin-languages-btn" icon="language-outline" title="Languages" sub="Add a language, upload its translation, or turn it on" onPress={() => router.push('/admin-languages')} />
                  <MenuRow testID="admin-activity-btn" icon="time-outline" title="Activity log" sub="Every change made in this panel, and by whom" onPress={() => router.push('/admin-activity')} />
                </>
              )}
              {who.role === 'owner' ? (
                <>
                  <MenuRow testID="admin-logins-btn" icon="key-outline" title="Admin logins" sub="Add people to this panel, choose what they can do, or remove them" onPress={() => router.push('/admin-logins')} />
                  {Platform.OS === 'web' ? <MenuRow testID="admin-payment-settings-btn" icon="card-outline" title="Payment settings" sub="Set your UPI ID, PayPal and Stripe keys" onPress={() => router.push('/admin-payment-settings')} /> : null}
                </>
              ) : <MenuRow testID="admin-my-pin-btn" icon="keypad-outline" title="Change my PIN" onPress={() => router.push('/admin-logins')} />}
              {support ? null : <MenuRow testID="admin-settings-btn" icon="settings-outline" title="Settings" sub={who.role === 'owner' ? 'SMS, your PIN, support contact and app links' : 'Support contact and app links'} onPress={() => router.push('/admin-settings')} />}
            </English>
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function StatCard({ label, value, onPress, warn }: { label: string; value: string | number; onPress?: () => void; warn?: boolean }) {
  useThemeMode();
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

const styles = themed(() => ({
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
  planListCard: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border, paddingHorizontal: 16 },
  planRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
  planRowDivider: { borderBottomWidth: 1, borderBottomColor: theme.color.border },
  planRowLabel: { fontSize: 14, color: theme.color.onSurface, fontWeight: '600' },
  planRowValue: { fontSize: 14, color: theme.color.onSurfaceMuted, fontWeight: '700' },
}));
