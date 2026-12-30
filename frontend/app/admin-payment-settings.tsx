import React, { useCallback, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator, Image, Switch } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { pickAndUploadImage } from '@/src/utils/pickAndUploadImage';
import { notify, confirmAction } from '@/src/utils/alert';

/** Admin screen to configure UPI (VPA + optional static QR code, e.g. from
 * PhonePe/GPay), PayPal and Stripe (secret + webhook key) without touching env vars
 * or redeploying. See backend server.py's _payment_settings helper and
 * /admin/payment-settings routes. Stripe keys are write-only here -- once
 * saved, the backend never echoes the full value back, only whether one is
 * set and its last 4 characters. */
export default function AdminPaymentSettings() {
  useThemeMode();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);

  const [upiVpa, setUpiVpa] = useState('');
  const [upiPayeeName, setUpiPayeeName] = useState('');
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null);

  const [stripeKeySet, setStripeKeySet] = useState(false);
  const [stripeKeyLast4, setStripeKeyLast4] = useState<string | null>(null);
  const [stripeWebhookSet, setStripeWebhookSet] = useState(false);
  const [stripeKeyInput, setStripeKeyInput] = useState('');
  const [stripeWebhookInput, setStripeWebhookInput] = useState('');

  const [paypal, setPaypal] = useState<{ set: boolean; last4: string | null; sandbox: boolean }>({ set: false, last4: null, sandbox: false });
  const [paypalId, setPaypalId] = useState('');
  const [paypalSecret, setPaypalSecret] = useState('');
  const [paypalTest, setPaypalTest] = useState(false);
  const [inApp, setInApp] = useState(true);

  const showPaypal = (s: any) => setPaypal({ set: s.paypal_set, last4: s.paypal_client_id_last4, sandbox: s.paypal_sandbox });
  const savePaypal = async () => {
    setSaving(true);
    try {
      showPaypal(await adminApi('/admin/payment-settings', { method: 'PUT', body: { paypal_client_id: paypalId.trim(), paypal_secret: paypalSecret.trim(), paypal_sandbox: paypalTest } }));
      setPaypalId(''); setPaypalSecret('');
      notify('Saved', 'PayPal accepted these keys. Sellers can now pay with PayPal.');
    } catch (e: any) { notify('Could not save', e.message); } finally { setSaving(false); }
  };
  const clearPaypal = () => confirmAction('Remove PayPal?', 'PayPal stops being offered until you add keys again.', {
    text: 'Remove', style: 'destructive', onPress: async () => {
      try { showPaypal(await adminApi('/admin/payment-settings', { method: 'PUT', body: { clear_paypal: true } })); } catch (e: any) { notify('Could not remove', e.message); }
    },
  });
  const changeInApp = async (on: boolean) => {
    setInApp(on);
    try { await adminApi('/admin/payment-settings', { method: 'PUT', body: { pay_in_app: on } }); } catch (e: any) { setInApp(!on); notify('Could not save', e.message); }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const s: any = await adminApi('/admin/payment-settings');
      setUpiVpa(s.upi_vpa || '');
      setUpiPayeeName(s.upi_payee_name || '');
      setQrImageUrl(s.upi_qr_image_url || null);
      setStripeKeySet(s.stripe_secret_key_set);
      setStripeKeyLast4(s.stripe_secret_key_last4);
      setStripeWebhookSet(s.stripe_webhook_secret_set);
      showPaypal(s);
      setInApp(s.pay_in_app);
    } catch (e: any) {
      notify('Could not load payment settings', e.message);
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const saveUpi = async () => {
    setSaving(true);
    try {
      await adminApi('/admin/payment-settings', {
        method: 'PUT',
        body: { upi_vpa: upiVpa.trim(), upi_payee_name: upiPayeeName.trim() },
      });
      notify('Saved', 'UPI settings updated.');
    } catch (e: any) {
      notify('Could not save', e.message);
    } finally { setSaving(false); }
  };

  const uploadQr = async () => {
    try {
      setUploadingQr(true);
      const url = await pickAndUploadImage();
      if (url) {
        await adminApi('/admin/payment-settings', { method: 'PUT', body: { upi_qr_image_url: url } });
        setQrImageUrl(url);
      }
    } catch (e: any) {
      notify('Upload failed', e.message);
    } finally { setUploadingQr(false); }
  };

  const removeQr = () => {
    confirmAction(
      'Remove QR code?',
      'Sellers will see a QR code made from your UPI ID, with the amount filled in.',
      { text: 'Remove', style: 'destructive', onPress: async () => {
        try {
          await adminApi('/admin/payment-settings', { method: 'PUT', body: { clear_upi_qr_image_url: true } });
          setQrImageUrl(null);
        } catch (e: any) {
          notify('Could not remove', e.message);
        }
      } },
    );
  };

  const saveStripeKey = async () => {
    if (!stripeKeyInput.trim()) return;
    setSaving(true);
    try {
      const s: any = await adminApi('/admin/payment-settings', { method: 'PUT', body: { stripe_secret_key: stripeKeyInput.trim() } });
      setStripeKeySet(s.stripe_secret_key_set);
      setStripeKeyLast4(s.stripe_secret_key_last4);
      setStripeKeyInput('');
      notify('Saved', 'Stripe secret key updated.');
    } catch (e: any) {
      notify('Could not save', e.message);
    } finally { setSaving(false); }
  };

  const clearStripeKey = () => {
    confirmAction(
      'Remove Stripe secret key?',
      'Stripe card payments will stop being offered until a new key is set.',
      { text: 'Remove', style: 'destructive', onPress: async () => {
        try {
          const s: any = await adminApi('/admin/payment-settings', { method: 'PUT', body: { clear_stripe_secret_key: true } });
          setStripeKeySet(s.stripe_secret_key_set);
          setStripeKeyLast4(s.stripe_secret_key_last4);
        } catch (e: any) {
          notify('Could not remove', e.message);
        }
      } },
    );
  };

  const saveStripeWebhook = async () => {
    if (!stripeWebhookInput.trim()) return;
    setSaving(true);
    try {
      const s: any = await adminApi('/admin/payment-settings', { method: 'PUT', body: { stripe_webhook_secret: stripeWebhookInput.trim() } });
      setStripeWebhookSet(s.stripe_webhook_secret_set);
      setStripeWebhookInput('');
      notify('Saved', 'Stripe webhook secret updated.');
    } catch (e: any) {
      notify('Could not save', e.message);
    } finally { setSaving(false); }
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
        <Pressable testID="admin-payment-settings-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Payment Settings</Text>
        <View style={{ width: 26 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.sectionTitle}>Pay buttons in the phone app</Text>
            <Text style={[styles.helper, { marginBottom: 0 }]}>Off: the phone app only offers to contact you, and sellers pay on the website. Google and Apple have rules about payments inside apps.</Text>
          </View>
          <Switch testID="pay-in-app" accessibilityLabel="Pay buttons in the phone app" value={inApp} onValueChange={changeInApp} />
        </View>

        <View style={styles.divider} />

        <Text style={styles.sectionTitle}>UPI (India)</Text>
        <Text style={styles.helper}>
          Sellers pay this VPA directly from PhonePe, GPay, or any UPI app and submit the transaction reference for
          you to verify from Payment Requests.
        </Text>
        <FormField testID="upi-vpa-input" label="UPI ID (VPA)" placeholder="yourstore@okaxis" value={upiVpa} onChangeText={setUpiVpa} autoCapitalize="none" />
        <FormField testID="upi-payee-input" label="Payee name shown to sellers" value={upiPayeeName} onChangeText={setUpiPayeeName} />
        <PrimaryButton testID="upi-save-btn" title="Save UPI settings" onPress={saveUpi} loading={saving} />

        <View style={{ height: 24 }} />
        <Text style={styles.subTitle}>QR code (optional)</Text>
        <Text style={styles.helper}>
          Sellers already see a QR code made from your UPI ID with the exact amount filled in. Upload your own only if
          you want that shown instead. Sellers then type the amount themselves.
        </Text>
        {qrImageUrl ? (
          <View style={{ alignItems: 'center', marginBottom: 12 }}>
            <Image source={{ uri: qrImageUrl }} style={styles.qrPreview} />
            <Pressable testID="upi-qr-remove" onPress={removeQr} style={{ marginTop: 8 }}>
              <Text style={styles.removeLink}>Remove QR code</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable testID="upi-qr-upload" onPress={uploadQr} style={styles.uploadBtn} disabled={uploadingQr}>
            {uploadingQr ? <ActivityIndicator color={theme.color.brand} /> : (
              <>
                <Ionicons name="qr-code-outline" size={18} color={theme.color.brand} />
                <Text style={styles.uploadBtnText}>Upload QR code image</Text>
              </>
            )}
          </Pressable>
        )}

        <View style={styles.divider} />

        <Text style={styles.sectionTitle}>PayPal (other countries)</Text>
        <Text style={styles.helper}>
          Automatic: the plan turns on as soon as PayPal has the money. In the PayPal developer dashboard, open Apps &
          Credentials, choose Live, create an app and copy its client ID and secret here.
        </Text>
        <View style={styles.statusRow}>
          <Ionicons name={paypal.set ? 'checkmark-circle' : 'close-circle-outline'} size={18} color={paypal.set ? theme.color.success : theme.color.onSurfaceMuted} />
          <Text testID="paypal-status" style={styles.statusText}>{paypal.set ? `Connected (••••${paypal.last4})` : 'Not connected'}</Text>
        </View>
        {paypal.sandbox ? <Text style={[styles.helper, { color: theme.color.error, fontWeight: '700' }]}>Test mode: plans turn on without real money. Use live keys before sellers pay.</Text> : null}
        <FormField testID="paypal-id-input" label="PayPal client ID" value={paypalId} onChangeText={setPaypalId} autoCapitalize="none" autoCorrect={false} />
        <FormField testID="paypal-secret-input" label="PayPal secret" secureTextEntry value={paypalSecret} onChangeText={setPaypalSecret} autoCapitalize="none" />
        <View style={[styles.statusRow, { justifyContent: 'space-between' }]}>
          <Text style={styles.statusText}>These are sandbox (test) keys</Text>
          <Switch testID="paypal-sandbox" accessibilityLabel="These are sandbox (test) keys" value={paypalTest} onValueChange={setPaypalTest} />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><PrimaryButton testID="paypal-save" title="Check and save" onPress={savePaypal} loading={saving} variant="secondary" /></View>
          {paypal.set ? <Pressable testID="paypal-clear" onPress={clearPaypal} style={styles.clearBtn}><Text style={styles.clearBtnText}>Remove</Text></Pressable> : null}
        </View>

        <View style={styles.divider} />

        <Text style={styles.sectionTitle}>Stripe (international)</Text>
        <Text style={styles.helper}>
          Card payments are fully automated via Stripe Checkout -- no manual approval needed. Use the Secret key
          from your Stripe dashboard (starts with sk_), not the Publishable key.
        </Text>
        <View style={styles.statusRow}>
          <Ionicons name={stripeKeySet ? 'checkmark-circle' : 'close-circle-outline'} size={18} color={stripeKeySet ? theme.color.success : theme.color.onSurfaceMuted} />
          <Text style={styles.statusText}>
            {stripeKeySet ? `Secret key configured (••••${stripeKeyLast4})` : 'No secret key set'}
          </Text>
        </View>
        <FormField
          testID="stripe-key-input" label="Stripe secret key" placeholder="sk_live_..." secureTextEntry
          value={stripeKeyInput} onChangeText={setStripeKeyInput} autoCapitalize="none"
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <PrimaryButton testID="stripe-key-save" title="Save key" onPress={saveStripeKey} loading={saving} variant="secondary" />
          </View>
          {stripeKeySet && (
            <Pressable testID="stripe-key-clear" onPress={clearStripeKey} style={styles.clearBtn}>
              <Text style={styles.clearBtnText}>Remove</Text>
            </Pressable>
          )}
        </View>

        <View style={{ height: 16 }} />
        <View style={styles.statusRow}>
          <Ionicons name={stripeWebhookSet ? 'checkmark-circle' : 'close-circle-outline'} size={18} color={stripeWebhookSet ? theme.color.success : theme.color.onSurfaceMuted} />
          <Text style={styles.statusText}>{stripeWebhookSet ? 'Webhook secret configured' : 'No webhook secret set'}</Text>
        </View>
        <Text style={styles.helper}>
          Create a webhook in your Stripe dashboard pointed at /api/billing/stripe/webhook, listening for
          checkout.session.completed, then paste its signing secret here.
        </Text>
        <FormField
          testID="stripe-webhook-input" label="Stripe webhook secret" placeholder="whsec_..." secureTextEntry
          value={stripeWebhookInput} onChangeText={setStripeWebhookInput} autoCapitalize="none"
        />
        <PrimaryButton testID="stripe-webhook-save" title="Save webhook secret" onPress={saveStripeWebhook} loading={saving} variant="secondary" />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  sectionTitle: { fontSize: 16, fontWeight: '700', marginBottom: 6 },
  subTitle: { fontSize: 14, fontWeight: '700', marginBottom: 6 },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 12, marginBottom: 14 },
  divider: { height: 1, backgroundColor: theme.color.border, marginVertical: 24 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  statusText: { fontSize: 13, color: theme.color.onSurface },
  uploadBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surfaceSecondary, marginBottom: 12 },
  uploadBtnText: { color: theme.color.brand, fontWeight: '600', fontSize: 13 },
  qrPreview: { width: 160, height: 160, borderRadius: 12, borderWidth: 1, borderColor: theme.color.border },
  removeLink: { color: theme.color.error, fontWeight: '600', fontSize: 12 },
  clearBtn: { justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.error },
  clearBtnText: { color: theme.color.error, fontWeight: '700', fontSize: 13 },
}));
