import React, { useCallback, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator, Linking } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { notify } from '@/src/utils/alert';

/** WhatsApp is the primary support channel (opens with a predefined
 * message, prefilled with the seller's mobile/shop so support has context
 * immediately); email is the backup for when WhatsApp isn't available. The
 * WhatsApp number and email address are both admin-configurable (see
 * backend server.py's /admin/support-settings) -- this screen just reads
 * whatever is currently set. */
export default function Support() {
  useThemeMode();
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [contact, setContact] = useState<{ whatsapp_number: string | null; email: string | null }>({
    whatsapp_number: null, email: null,
  });
  const [me, setMe] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [support, user] = await Promise.all([api('/support'), api('/me')]);
      setContact(support as any);
      setMe(user);
    } catch (e: any) {
      notify('Could not load support info', e.message);
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const supportMessage = () => {
    const lines = ['Hi, I need help with my NowSell account.'];
    if (me?.mobile_number) lines.push(`Mobile: ${me.mobile_number}`);
    if (me?.handle) lines.push(`Shop: /${me.handle}`);
    return lines.join('\n');
  };

  const openWhatsApp = () => {
    if (!contact.whatsapp_number) return;
    const digits = contact.whatsapp_number.replace(/[^0-9]/g, '');
    Linking.openURL(`https://wa.me/${digits}?text=${encodeURIComponent(supportMessage())}`).catch(() =>
      notify('Could not open WhatsApp', "Make sure WhatsApp is installed, or email us instead.")
    );
  };

  const openEmail = () => {
    if (!contact.email) return;
    Linking.openURL(
      `mailto:${contact.email}?subject=${encodeURIComponent('NowSell support')}&body=${encodeURIComponent(supportMessage())}`
    ).catch(() => notify('Could not open email app', `You can reach us directly at ${contact.email}.`));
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
        <Pressable testID="support-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Contact Support</Text>
        <View style={{ width: 26 }} />
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
        <Text style={styles.helper}>Have a question or an issue with your account? Reach out and we&apos;ll help.</Text>

        {contact.whatsapp_number ? (
          <Pressable testID="support-whatsapp-btn" onPress={openWhatsApp} style={[styles.card, styles.whatsappCard]}>
            <Ionicons name="logo-whatsapp" size={28} color="#25D366" />
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={styles.cardTitle}>Chat on WhatsApp</Text>
              <Text style={styles.cardSub}>Fastest way to reach us -- opens with your details prefilled</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
          </Pressable>
        ) : null}

        {contact.email ? (
          <Pressable testID="support-email-btn" onPress={openEmail} style={styles.card}>
            <Ionicons name="mail-outline" size={26} color={theme.color.brand} />
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={styles.cardTitle}>Email us</Text>
              <Text style={styles.cardSub}>{contact.email}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
          </Pressable>
        ) : null}

        {!contact.whatsapp_number && !contact.email ? (
          <Text style={styles.empty}>Support contact details haven&apos;t been set up yet.</Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 13, marginBottom: 20 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  whatsappCard: { borderColor: theme.color.whatsapp.line },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  empty: { textAlign: 'center', color: theme.color.onSurfaceMuted, marginTop: 20 },
}));
