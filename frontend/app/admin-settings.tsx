import React, { useCallback, useState } from 'react';
import { View, Pressable, Switch, KeyboardAvoidingView, Platform, ActivityIndicator, ScrollView } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { setAdminPin } from '@/src/api/client';
import { adminApi, useAdmin } from '@/src/api/admin';
import { confirmAction, notify } from '@/src/utils/alert';

export default function AdminSettings() {
  useThemeMode();
  const router = useRouter();
  const owner = useAdmin()?.role === 'owner';
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<'dev' | 'twilio'>('dev');
  const [twilioConfigured, setTwilioConfigured] = useState(false);
  const [togglingProvider, setTogglingProvider] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [savingSupport, setSavingSupport] = useState(false);
  const [orderSms, setOrderSms] = useState(false);
  const [appStore, setAppStore] = useState('');
  const [playStore, setPlayStore] = useState('');
  const [savingLinks, setSavingLinks] = useState(false);

  const [demo, setDemo] = useState<any>(null);
  const [demoBusy, setDemoBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, support, site] = await Promise.all([
        adminApi<{ otp_provider: 'dev' | 'twilio'; twilio_configured: boolean; order_sms_enabled: boolean }>('/admin/settings'),
        adminApi<{ whatsapp_number: string; email: string }>('/admin/support-settings'),
        adminApi<{ app_store_url: string | null; play_store_url: string | null }>('/admin/site-settings'),
      ]);
      setDemo(await adminApi('/admin/demo-login'));
      setOrderSms(s.order_sms_enabled);
      setAppStore(site.app_store_url || '');
      setPlayStore(site.play_store_url || '');
      setProvider(s.otp_provider);
      setTwilioConfigured(s.twilio_configured);
      setWhatsappNumber(support.whatsapp_number || '');
      setSupportEmail(support.email || '');
    } catch (e: any) {
      notify('Could not load settings', e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const toggleProvider = async (value: boolean) => {
    const next = value ? 'twilio' : 'dev';
    if (next === 'twilio' && !twilioConfigured) {
      notify(
        'Twilio not configured',
        "Set TWILIO_ACCOUNT_SID, either TWILIO_AUTH_TOKEN or TWILIO_API_KEY+TWILIO_API_SECRET, and either TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM_NUMBER on the backend, then try again."
      );
      return;
    }
    try {
      setTogglingProvider(true);
      await adminApi('/admin/settings', { method: 'PUT', body: { otp_provider: next } });
      setProvider(next);
    } catch (e: any) {
      notify('Could not switch provider', e.message);
    } finally { setTogglingProvider(false); }
  };

  const toggleOrderSms = async (value: boolean) => {
    try {
      await adminApi('/admin/settings', { method: 'PUT', body: { order_sms_enabled: value } });
      setOrderSms(value);
    } catch (e: any) { notify('Could not change order texts', e.message); }
  };

  const changeDemo = async (path: string, method: string, body?: any) => {
    setDemoBusy(true);
    try { setDemo(await adminApi(`/admin/demo-login${path}`, { method, body })); } catch (e: any) { notify('Could not change the demo login', e.message); } finally { setDemoBusy(false); }
  };

  const saveLinks = async () => {
    setSavingLinks(true);
    try {
      await adminApi('/admin/site-settings', { method: 'PUT', body: { app_store_url: appStore.trim(), play_store_url: playStore.trim() } });
      notify('Updated', 'The website now uses these links.');
    } catch (e: any) { notify('Could not save links', e.message); } finally { setSavingLinks(false); }
  };

  const changeAdminPin = async () => {
    if (!/^\d{6,10}$/.test(newPin)) { notify('Invalid PIN', '6-10 digits'); return; }
    try {
      await adminApi('/admin/settings', { method: 'PUT', body: { admin_pin: newPin } });
      await setAdminPin(newPin);
      setNewPin('');
      notify('Updated', 'Admin PIN updated.');
    } catch (e: any) {
      notify('Could not update PIN', e.message);
    }
  };

  const saveSupportContact = async () => {
    setSavingSupport(true);
    try {
      await adminApi('/admin/support-settings', {
        method: 'PUT',
        body: { whatsapp_number: whatsappNumber.trim(), email: supportEmail.trim() },
      });
      notify('Updated', 'Support contact updated.');
    } catch (e: any) {
      notify('Could not update support contact', e.message);
    } finally {
      setSavingSupport(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable testID="admin-settings-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
          <Text style={styles.title}>Settings</Text>
          <View style={{ width: 26 }} />
        </View>
        {loading ? (
          <ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
            {owner ? (<>
            <View style={styles.card}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>SMS OTP (Twilio)</Text>
                <Text style={styles.cardSub}>
                  {provider === 'dev' ? 'DEV MODE — uses a fixed code for all signups' : 'Live — sends a real SMS code via Twilio'}
                </Text>
                {!twilioConfigured ? <Text style={styles.cardWarn}>Twilio isn&apos;t configured on the server yet.</Text> : null}
              </View>
              <Switch testID="admin-twilio-toggle" value={provider === 'twilio'} onValueChange={toggleProvider} disabled={togglingProvider} />
            </View>
            <View style={{ height: 12 }} />
            <View style={styles.card}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Text sellers about new orders</Text>
                <Text style={styles.cardSub}>Uses Twilio, so each text costs you money. A seller gets at most one every 10 minutes.</Text>
              </View>
              <Switch testID="admin-order-sms-toggle" value={orderSms} onValueChange={toggleOrderSms} disabled={!twilioConfigured} />
            </View>
            <View style={{ height: 24 }} />
            <Text style={styles.heading}>Change the owner PIN</Text>
            <FormField testID="admin-new-pin-input" label="New PIN (6-10 digits)" keyboardType="number-pad" secureTextEntry value={newPin} onChangeText={setNewPin} />
            <PrimaryButton testID="admin-change-pin-btn" title="Update owner PIN" onPress={changeAdminPin} />

            <View style={{ height: 24 }} />
            </>) : null}
            <Text style={styles.heading}>Support contact (shown to sellers)</Text>
            <Text style={styles.cardSub}>
              Sellers see these on their Contact Support screen -- WhatsApp as the primary option (opens with a
              predefined message), email as the backup.
            </Text>
            <View style={{ height: 12 }} />
            <FormField
              testID="admin-support-whatsapp-input" label="WhatsApp number" placeholder="+919876543210"
              value={whatsappNumber} onChangeText={setWhatsappNumber} keyboardType="phone-pad"
            />
            <FormField
              testID="admin-support-email-input" label="Support email" placeholder="support@nowsell.online"
              value={supportEmail} onChangeText={setSupportEmail} autoCapitalize="none" keyboardType="email-address"
            />
            <PrimaryButton testID="admin-support-save-btn" title="Save support contact" onPress={saveSupportContact} loading={savingSupport} />

            <View style={{ height: 24 }} />
            <Text style={styles.heading}>Demo login for app store reviewers</Text>
            <Text style={styles.cardSub}>Opens a sample toy shop and nothing else. Turn it on before you submit the app, and off once it is approved. Each time you turn it on, the code changes.</Text>
            <View style={{ height: 12 }} />
            <View style={styles.card}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>{demo?.on ? 'On' : 'Off'}</Text>
                {demo?.on ? <Text testID="demo-details" selectable style={[styles.cardSub, { fontSize: 14, color: theme.color.onSurface }]}>{`Mobile number: ${demo.mobile_number}\nCode: ${demo.code}\nPIN: choose any 4 digits`}</Text> : null}
              </View>
              <Switch testID="demo-toggle" accessibilityLabel="Demo login" value={!!demo?.on} disabled={demoBusy} onValueChange={on => { changeDemo('', 'PUT', { on }); }} />
            </View>
            {demo?.ready ? (
              <Pressable testID="demo-reset" disabled={demoBusy} style={{ paddingVertical: 12 }} onPress={() => confirmAction('Reset the demo shop?', 'It goes back to the sample products and orders it started with.', { text: 'Reset', onPress: () => { changeDemo('/reset', 'POST'); } })}>
                <Text style={{ color: theme.color.brand, fontWeight: '700' }}>{demoBusy ? 'Working…' : 'Reset demo shop'}</Text>
              </Pressable>
            ) : null}

            <View style={{ height: 24 }} />
            <Text style={styles.heading}>App download links (shown on the website)</Text>
            <Text style={styles.cardSub}>Until you add a link, the website says that app is coming soon and offers NowSell in the browser. The support contact above is also shown on the website.</Text>
            <View style={{ height: 12 }} />
            <FormField testID="admin-app-store-input" label="App Store link" placeholder="https://apps.apple.com/…" value={appStore} onChangeText={setAppStore} autoCapitalize="none" autoCorrect={false} />
            <FormField testID="admin-play-store-input" label="Google Play link" placeholder="https://play.google.com/store/apps/details?id=…" value={playStore} onChangeText={setPlayStore} autoCapitalize="none" autoCorrect={false} />
            <PrimaryButton testID="admin-links-save-btn" title="Save links" onPress={saveLinks} loading={savingLinks} />
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  heading: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  cardWarn: { color: theme.color.error, fontSize: 11, marginTop: 4 },
}));
