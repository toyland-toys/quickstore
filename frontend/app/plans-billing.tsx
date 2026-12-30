import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, View, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { notify } from '@/src/utils/alert';
import { FormField } from '@/src/components/FormField';
import { Chips } from '@/src/components/ui';
import { openInApp } from '@/src/utils/openInApp';

type Plan = {
  name: string;
  product_limit: number | null;
  duration_days: number | null;
  is_free?: boolean;
  price_inr_month: number;
  price_inr_year: number;
  price_usd_month: number;
  price_usd_year: number;
  extras: string[];
};

const EXTRA_LABEL: Record<string, string> = {
  visitor_analytics: 'Visitor analytics',
  custom_domain: 'Custom domain',
  priority_support: 'Priority support',
};

type Currency = 'INR' | 'USD';
const PAY_FROM = [{ value: 'INR', label: 'India (₹)' }, { value: 'USD', label: 'Other countries ($)' }] as const;

export default function PlansBilling() {
  useThemeMode();
  const router = useRouter();
  const [plans, setPlans] = useState<Record<string, Plan> | null>(null);
  const [current, setCurrent] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [switching, setSwitching] = useState<string | null>(null);
  const [paymentMethods, setPaymentMethods] = useState({
    upi_available: false, stripe_available: false, paypal_available: false, in_app: true,
  });
  const [opening, setOpening] = useState<string | null>(null);
  const [picked, setPicked] = useState<Currency | null>(null);
  // Set while a payment page is open, so coming back checks whether it went through.
  const paying = useRef(false);
  const [couponCode, setCouponCode] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [catalog, me, methods] = await Promise.all([
        api('/billing/plans', { auth: false }), api('/billing/me'), api('/billing/payment-methods', { auth: false }),
      ]);
      setPlans(catalog as Record<string, Plan>);
      setCurrent(me);
      setPaymentMethods(methods as any);
    } catch {} finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Testing shortcut: grants a plan with no payment. The backend reports whether
  // it's available (current.dev_mode) and blocks it outright in production.
  const upgrade = async (planKey: string) => {
    setSwitching(planKey);
    try {
      const status = await api('/billing/dev/subscribe', { method: 'POST', body: { plan: planKey } });
      setCurrent(status);
    } catch (e: any) {
      notify('Could not switch plan', e.message);
    } finally {
      setSwitching(null);
    }
  };

  // The card gateway tells the server a few seconds after the seller has paid.
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const app = AppState.addEventListener('change', state => {
      if (state !== 'active' || !paying.current) return;
      paying.current = false;
      for (const wait of [0, 4000, 10000]) timers.push(setTimeout(() => { api('/billing/me').then(setCurrent).catch(() => {}); }, wait));
    });
    return () => { app.remove(); timers.forEach(clearTimeout); };
  }, []);

  const payOnline = async (planKey: string, method: 'paypal' | 'stripe') => {
    setOpening(`${method}-${planKey}`);
    try {
      const res: any = await api(`/billing/${method}/checkout`, {
        method: 'POST',
        body: { plan: planKey, coupon_code: couponCode.trim() || null, web: Platform.OS === 'web' },
      });
      paying.current = true;
      await openInApp(res.checkout_url);
      // An iPhone only gets here once the page is closed; Android tells us through AppState.
      if (Platform.OS === 'ios') { paying.current = false; await load(); }
    } catch (e: any) {
      paying.current = false;
      notify('Could not start the payment', e.message);
    } finally {
      setOpening(null);
    }
  };

  const currency: Currency = picked || current?.pays_in || 'INR';
  const allowed = Platform.OS === 'web' || paymentMethods.in_app;
  const upi = allowed && currency === 'INR' && paymentMethods.upi_available;
  const paypal = allowed && currency === 'USD' && paymentMethods.paypal_available;
  const card = allowed && currency === 'USD' && paymentMethods.stripe_available;
  const canPay = upi || paypal || card;
  const price = (inr: number, usd: number) => (currency === 'INR' ? `₹${inr.toLocaleString('en-IN')}` : `$${usd.toLocaleString('en-US')}`);
  const unsettled = current?.unsettled;
  const planKeys = plans
    ? Object.keys(plans).sort((a, b) =>
        Number(!!plans[b].is_free) - Number(!!plans[a].is_free) || plans[a].price_inr_month - plans[b].price_inr_month)
    : [];
  const onFreePlan = !!plans?.[current?.plan]?.is_free || current?.plan === 'free';

  if (loading && !plans) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={theme.color.brand} /></View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="plans-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Plans & Billing</Text>
        <View style={{ width: 26 }} />
      </View>

      {current?.dev_mode ? (
        <View style={styles.devBanner}>
          <Ionicons name="construct-outline" size={16} color={theme.color.warning} />
          <Text style={styles.devBannerText}>
            Dev mode: the Switch button grants the plan instantly, no real purchase. Disabled automatically in production.
          </Text>
        </View>
      ) : null}

      {current ? (
        <View style={styles.currentCard}>
          <Text style={styles.currentLabel}>Current plan</Text>
          <Text style={styles.currentPlan}>{current.plan_name}</Text>
          {current.plan === 'free' && current.days_left !== null ? (
            <Text style={[styles.currentSub, current.days_left <= 3 && styles.currentSubWarn]}>
              {current.active
                ? `${current.days_left} day${current.days_left === 1 ? '' : 's'} left in your free trial`
                : 'Your free trial has ended — your store is offline until you upgrade'}
            </Text>
          ) : (
            <Text style={styles.currentSub}>
              {current.product_limit ? `Up to ${current.product_limit} products` : 'Unlimited products'}
            </Text>
          )}
          {!onFreePlan && current.period_end ? (
            <Text testID="plan-expiry" style={[styles.currentSub, !current.active && styles.currentSubWarn]}>
              {current.active ? 'Paid until ' : 'Ended on '}
              {new Date(current.period_end).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
              {current.active ? '' : ' — your store is offline until you renew'}
            </Text>
          ) : null}
        </View>
      ) : null}

      {unsettled ? (
        <View testID="plans-unsettled" style={[styles.devBanner, { marginTop: 12, marginBottom: 0 }]}>
          <Ionicons name={unsettled.state === 'pending' ? 'time-outline' : 'alert-circle-outline'} size={18} color={theme.color.warning} />
          <Text style={[styles.devBannerText, { fontSize: 13 }]}>
            {unsettled.state === 'pending'
              ? "We're checking your payment. Your plan turns on once it is confirmed, so there is no need to pay again."
              : 'We could not find your last UPI payment. Check the reference number and send it again, or contact us.'}
          </Text>
        </View>
      ) : null}

      <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: canPay ? 10 : 0 }}>
        <Chips testID="pay-from" options={PAY_FROM} value={currency} onChange={setPicked} />
      </View>

      {canPay ? (
        <View style={{ paddingHorizontal: 16 }}>
          <FormField
            testID="plans-coupon-input"
            label="Have a coupon code?"
            placeholder="Optional"
            value={couponCode}
            onChangeText={setCouponCode}
            autoCapitalize="characters"
          />
        </View>
      ) : null}

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
        {plans && planKeys.map((key) => {
          const plan = plans[key];
          const isCurrent = current?.plan === key;
          const isFree = !!plan.is_free;
          return (
            <View key={key} style={[styles.planCard, isCurrent && styles.planCardActive]} testID={`plan-${key}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <Text style={styles.planName}>{plan.name}</Text>
                {isCurrent ? <View style={styles.currentPill}><Text style={styles.currentPillText}>Current</Text></View> : null}
              </View>

              {isFree ? (
                <Text style={styles.planPrice}>Free for {plan.duration_days} days</Text>
              ) : (
                <>
                  <Text style={styles.planPrice}>{price(plan.price_inr_month, plan.price_usd_month)}<Text style={styles.planPriceSub}>/month</Text></Text>
                  <Text style={styles.planPriceNote}>Billed annually at {price(plan.price_inr_year, plan.price_usd_year)}/year</Text>
                </>
              )}

              <Text style={styles.planLimit}>
                {plan.product_limit ? `Up to ${plan.product_limit} products` : 'Unlimited products'}
              </Text>

              {plan.extras.length > 0 && (
                <View style={{ marginTop: 8 }}>
                  {plan.extras.map((extra) => (
                    <View key={extra} style={styles.extraRow}>
                      <Ionicons name="checkmark-circle" size={16} color={theme.color.success} />
                      <Text style={styles.extraText}>{EXTRA_LABEL[extra] || extra}</Text>
                    </View>
                  ))}
                </View>
              )}

              {!isCurrent && current?.dev_mode ? (
                <Pressable
                  testID={`upgrade-${key}`}
                  style={[styles.upgradeBtn, switching === key && { opacity: 0.6 }]}
                  onPress={() => upgrade(key)}
                  disabled={switching !== null}
                >
                  {switching === key ? (
                    <ActivityIndicator color={theme.color.onBrand} />
                  ) : (
                    <Text style={styles.upgradeBtnText}>Switch to this plan (dev)</Text>
                  )}
                </Pressable>
              ) : null}

              {isFree ? null : (
                <View style={styles.altPayRow}>
                  {canPay ? (
                    <Text style={styles.altPayLabel}>
                      {isCurrent ? 'Renew for 1 year. Any time you have left is kept.' : 'Get 1 year of this plan, starting today'}
                    </Text>
                  ) : null}
                  {upi ? <PayButton id={`pay-upi-${key}`} title="Pay with UPI" onPress={() => router.push({ pathname: '/pay-upi', params: { plan: key, coupon: couponCode.trim() || undefined } })} /> : null}
                  {paypal ? <PayButton id={`pay-paypal-${key}`} title="Pay with PayPal" busy={opening === `paypal-${key}`} disabled={!!opening} onPress={() => payOnline(key, 'paypal')} /> : null}
                  {card ? <PayButton id={`pay-stripe-${key}`} title="Pay by card" busy={opening === `stripe-${key}`} disabled={!!opening} onPress={() => payOnline(key, 'stripe')} /> : null}
                  <PayButton id={`plan-support-${key}`} plain={canPay} title={isCurrent ? 'Contact us to renew' : 'Contact us to upgrade'} onPress={() => router.push('/support')} />
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

function PayButton({ id, title, onPress, busy, disabled, plain }: { id: string; title: string; onPress: () => void; busy?: boolean; disabled?: boolean; plain?: boolean }) {
  useThemeMode();
  return (
    <Pressable testID={id} onPress={onPress} disabled={disabled} style={[styles.payBtn, plain && styles.payBtnPlain, disabled && { opacity: 0.6 }]}>
      {busy ? <ActivityIndicator color={theme.color.onBrand} /> : <Text style={[styles.payBtnText, plain && { color: theme.color.brand }]}>{title}</Text>}
    </Pressable>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  devBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.color.amber.bg, borderRadius: 12, padding: 10, marginHorizontal: 16, marginBottom: 12, borderWidth: 1, borderColor: theme.color.amber.line },
  devBannerText: { flex: 1, fontSize: 11, color: theme.color.warning, fontWeight: '600' },
  currentCard: { marginHorizontal: 16, backgroundColor: theme.color.brandTertiary, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: theme.color.border },
  currentLabel: { fontSize: 12, color: theme.color.onSurfaceMuted },
  currentPlan: { fontSize: 20, fontWeight: '700', marginTop: 2 },
  currentSub: { fontSize: 13, color: theme.color.onSurfaceMuted, marginTop: 4 },
  currentSubWarn: { color: theme.color.error, fontWeight: '600' },
  planCard: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  planCardActive: { borderColor: theme.color.brand, borderWidth: 2 },
  planName: { fontSize: 17, fontWeight: '700' },
  planPrice: { fontSize: 24, fontWeight: '700', marginTop: 8 },
  planPriceSub: { fontSize: 14, fontWeight: '400', color: theme.color.onSurfaceMuted },
  planPriceNote: { fontSize: 12, color: theme.color.onSurfaceMuted, marginTop: 2 },
  planLimit: { fontSize: 13, color: theme.color.onSurface, marginTop: 10, fontWeight: '600' },
  extraRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  extraText: { fontSize: 13, color: theme.color.onSurface },
  currentPill: { backgroundColor: theme.color.brand, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  currentPillText: { color: theme.color.onBrand, fontSize: 11, fontWeight: '700' },
  upgradeBtn: { marginTop: 14, backgroundColor: theme.color.brand, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  upgradeBtnText: { color: theme.color.onBrand, fontWeight: '700' },
  altPayRow: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: theme.color.border },
  altPayLabel: { fontSize: 12, color: theme.color.onSurfaceMuted },
  payBtn: { marginTop: 10, backgroundColor: theme.color.brand, borderRadius: 12, minHeight: 46, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  payBtnPlain: { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.color.border },
  payBtnText: { color: theme.color.onBrand, fontWeight: '700', fontSize: 14, textAlign: 'center' },
}));
