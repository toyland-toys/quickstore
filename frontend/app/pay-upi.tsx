import React, { useCallback, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator, Linking, Image, Platform } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { pickAndUploadImage } from '@/src/utils/pickAndUploadImage';
import { notify } from '@/src/utils/alert';

/** UPI has no way to tell us a payment arrived, so the seller pays, then sends
 * the reference number here, and an admin approves it (app/admin-payments.tsx),
 * which is what turns the plan on. */
export default function PayUpi() {
  useThemeMode();
  const router = useRouter();
  const { plan, coupon: couponParam } = useLocalSearchParams<{ plan: string; coupon?: string }>();
  const [details, setDetails] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [utrRef, setUtrRef] = useState('');
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [applyingCoupon, setApplyingCoupon] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  const load = useCallback(async (coupon?: string) => {
    setLoading(true);
    try {
      const qs = coupon ? `&coupon=${encodeURIComponent(coupon)}` : '';
      setDetails(await api(`/billing/upi/details?plan=${encodeURIComponent(plan)}${qs}`));
      setCouponError(null);
    } catch (e: any) {
      if (coupon) {
        setCouponError(e.message);
        // Fall back to the undiscounted amount rather than leaving the page
        // with nothing to show -- a bad/expired coupon shouldn't block paying.
        try {
          setDetails(await api(`/billing/upi/details?plan=${encodeURIComponent(plan)}`));
        } catch (e2: any) {
          notify('Could not load UPI details', e2.message);
        }
      } else {
        notify('Could not load UPI details', e.message);
      }
    } finally {
      setLoading(false);
    }
  }, [plan]);

  useFocusEffect(useCallback(() => { load(couponParam || undefined); }, [load, couponParam]));

  const applyCoupon = async () => {
    if (!couponInput.trim()) return;
    setApplyingCoupon(true);
    try {
      await load(couponInput.trim());
    } finally {
      setApplyingCoupon(false);
    }
  };

  const openPay = (link: string, missing: string) => {
    Linking.openURL(link).catch(() => notify('Could not open the app', missing));
  };

  const attachScreenshot = async () => {
    try {
      setUploading(true);
      const url = await pickAndUploadImage();
      if (url) setScreenshotUrl(url);
    } catch (e: any) {
      notify('Upload failed', e.message);
    } finally { setUploading(false); }
  };

  const submit = async () => {
    if (!utrRef.trim()) { notify('Missing info', 'Enter the UPI transaction reference (UTR) from your payment app'); return; }
    try {
      setSubmitting(true);
      await api('/billing/upi/request', {
        method: 'POST',
        body: { plan, utr_ref: utrRef.trim(), screenshot_url: screenshotUrl, coupon_code: details?.coupon_applied || null },
      });
      setSubmitted(true);
    } catch (e: any) {
      notify('Could not submit', e.message);
    } finally { setSubmitting(false); }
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
        <Pressable testID="pay-upi-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Pay via UPI</Text>
        <View style={{ width: 26 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60 }}>
        {submitted ? (
          <View style={styles.pendingCard}>
            <Ionicons name="time-outline" size={32} color={theme.color.brand} />
            <Text style={styles.pendingTitle}>Submitted for review</Text>
            <Text style={styles.pendingText}>
              We&apos;ll verify your payment and activate your plan shortly. You can check back on Plans & Billing.
            </Text>
            <PrimaryButton testID="pay-upi-done" title="Back to Plans & Billing" onPress={() => router.back()} />
          </View>
        ) : details ? (
          <>
            <View style={styles.card}>
              <Text style={styles.amountLabel}>Amount to pay</Text>
              {details.coupon_applied ? (
                <Text style={styles.strikeAmount}>₹{details.original_amount_inr.toLocaleString('en-IN')}</Text>
              ) : null}
              <Text style={styles.amount}>₹{details.amount_inr.toLocaleString('en-IN')}</Text>
              {details.coupon_applied ? (
                <Text style={styles.couponApplied}>Coupon {details.coupon_applied} applied</Text>
              ) : null}
              <Text style={styles.sub}>Pay to</Text>
              <Text style={styles.vpa}>{details.vpa}</Text>
              <Text style={styles.sub}>{details.payee_name}</Text>
              <View style={{ alignItems: 'center', marginVertical: 12 }}>
                <Image testID="pay-upi-qr" source={{ uri: details.qr_image_url || details.qr }} resizeMode="contain" style={styles.qrImage} />
                <Text style={[styles.sub, { textAlign: 'center' }]}>
                  {details.qr_image_url ? `Scan with any UPI app and enter ₹${details.amount_inr.toLocaleString('en-IN')}` : 'Scan with any UPI app. The amount is filled in.'}
                </Text>
              </View>
              {Platform.OS === 'web' ? null : (
                <View style={{ gap: 10 }}>
                  <PrimaryButton testID="pay-upi-phonepe" title="Pay with PhonePe" onPress={() => openPay(details.phonepe_link, 'PhonePe is not on this phone. Use another UPI app, or scan the QR code from another phone.')} />
                  <PrimaryButton testID="pay-upi-open-app" variant="secondary" title="Another UPI app" onPress={() => openPay(details.upi_link, 'No UPI app was found. Pay to the UPI ID above, or scan the QR code from another phone.')} />
                </View>
              )}
            </View>

            {!details.coupon_applied && (
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
                <View style={{ flex: 1 }}>
                  <FormField
                    testID="pay-upi-coupon-input" placeholder="Coupon code (optional)"
                    value={couponInput} onChangeText={setCouponInput} autoCapitalize="characters"
                    error={couponError || undefined}
                  />
                </View>
                <Pressable testID="pay-upi-apply-coupon" onPress={applyCoupon} style={styles.applyCouponBtn} disabled={applyingCoupon}>
                  {applyingCoupon ? <ActivityIndicator color={theme.color.brand} /> : <Text style={styles.applyCouponText}>Apply</Text>}
                </Pressable>
              </View>
            )}

            <Text style={styles.sectionTitle}>After paying</Text>
            <Text style={styles.helper}>
              Enter the UPI transaction reference (UTR) number shown in your payment app, so we can match it to your
              payment. You can also attach a screenshot.
            </Text>
            <FormField
              testID="pay-upi-utr-input"
              label="UPI transaction reference (UTR)"
              placeholder="e.g. 412345678901"
              value={utrRef}
              onChangeText={setUtrRef}
            />
            <Pressable testID="pay-upi-attach-screenshot" onPress={attachScreenshot} style={styles.attachBtn} disabled={uploading}>
              {uploading ? (
                <ActivityIndicator color={theme.color.brand} />
              ) : (
                <>
                  <Ionicons name={screenshotUrl ? 'checkmark-circle' : 'image-outline'} size={18} color={theme.color.brand} />
                  <Text style={styles.attachBtnText}>{screenshotUrl ? 'Screenshot attached' : 'Attach payment screenshot (optional)'}</Text>
                </>
              )}
            </Pressable>
            <View style={{ height: 16 }} />
            <PrimaryButton testID="pay-upi-submit" title="Submit for verification" onPress={submit} loading={submitting} />
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: theme.color.border, marginBottom: 20 },
  amountLabel: { fontSize: 12, color: theme.color.onSurfaceMuted },
  amount: { fontSize: 28, fontWeight: '700', marginTop: 2, marginBottom: 12 },
  strikeAmount: { fontSize: 15, color: theme.color.onSurfaceMuted, textDecorationLine: 'line-through', marginTop: 2 },
  couponApplied: { fontSize: 12, color: theme.color.success, fontWeight: '600', marginTop: -8, marginBottom: 12 },
  applyCouponBtn: { justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18, borderRadius: theme.radius.md, backgroundColor: theme.color.brandTertiary, height: 50 },
  applyCouponText: { color: theme.color.brand, fontWeight: '700', fontSize: 13 },
  sub: { fontSize: 12, color: theme.color.onSurfaceMuted, marginTop: 6 },
  vpa: { fontSize: 16, fontWeight: '700', marginBottom: 12 },
  qrImage: { width: 200, height: 200, borderRadius: 12, backgroundColor: '#FFFFFF' },
  sectionTitle: { fontSize: 14, fontWeight: '700', marginBottom: 6 },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 12, marginBottom: 14 },
  attachBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10 },
  attachBtnText: { color: theme.color.brand, fontWeight: '600', fontSize: 13 },
  pendingCard: { alignItems: 'center', padding: 24, gap: 10 },
  pendingTitle: { fontSize: 17, fontWeight: '700' },
  pendingText: { color: theme.color.onSurfaceMuted, fontSize: 13, textAlign: 'center', marginBottom: 10 },
}));
