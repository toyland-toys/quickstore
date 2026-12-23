import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Switch, KeyboardAvoidingView, Platform, ActivityIndicator, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { setAdminPin } from '@/src/api/client';
import { adminApi } from '@/src/api/admin';
import { notify } from '@/src/utils/alert';

export default function AdminSettings() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<'dev' | 'twilio'>('dev');
  const [twilioConfigured, setTwilioConfigured] = useState(false);
  const [togglingProvider, setTogglingProvider] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [savingSupport, setSavingSupport] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, support] = await Promise.all([
        adminApi<{ otp_provider: 'dev' | 'twilio'; twilio_configured: boolean }>('/admin/settings'),
        adminApi<{ whatsapp_number: string; email: string }>('/admin/support-settings'),
      ]);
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
            <View style={{ height: 24 }} />
            <Text style={styles.heading}>Change admin PIN</Text>
            <FormField testID="admin-new-pin-input" label="New PIN (6-10 digits)" keyboardType="number-pad" secureTextEntry value={newPin} onChangeText={setNewPin} />
            <PrimaryButton testID="admin-change-pin-btn" title="Update admin PIN" onPress={changeAdminPin} />

            <View style={{ height: 24 }} />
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
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  heading: { fontSize: 16, fontWeight: '700', marginBottom: 4 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  cardWarn: { color: theme.color.error, fontSize: 11, marginTop: 4 },
});
