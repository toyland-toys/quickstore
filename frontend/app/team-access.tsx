import React, { useState } from 'react';
import { View, Text, StyleSheet, Pressable, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { theme } from '@/src/theme';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api } from '@/src/api/client';
import { appOrigin } from '@/src/config';
import { notify } from '@/src/utils/alert';

export default function TeamAccess() {
  const router = useRouter();
  const [link, setLink] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [generating, setGenerating] = useState(false);

  const generate = async () => {
    setGenerating(true);
    try {
      const r: any = await api('/team/invite', { method: 'POST' });
      const url = `${appOrigin()}/team-join?token=${encodeURIComponent(r.token)}`;
      setLink(url);
      setSecondsLeft(r.expires_in_seconds);
      const interval = setInterval(() => {
        setSecondsLeft(s => {
          if (s <= 1) { clearInterval(interval); setLink(null); return 0; }
          return s - 1;
        });
      }, 1000);
    } catch (e: any) {
      notify('Could not create invite', e.message);
    } finally { setGenerating(false); }
  };

  const copy = () => { if (link) { Clipboard.setStringAsync(link); notify('Copied', 'Invite link copied to clipboard.'); } };
  const shareEmail = () => { if (link) Linking.openURL(`mailto:?subject=${encodeURIComponent('QuickSell account access')}&body=${encodeURIComponent(link)}`).catch(() => {}); };
  const shareWhatsApp = () => { if (link) Linking.openURL(`https://wa.me/?text=${encodeURIComponent(link)}`).catch(() => {}); };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="team-access-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.title}>Team account access</Text>
        <View style={{ width: 26 }} />
      </View>
      <View style={{ padding: 20 }}>
        <Text style={styles.helper}>
          Generate a link that lets a team member sign straight into this account -- full access, same as you. The link works for 5 minutes and only once.
        </Text>

        {link ? (
          <>
            <View style={styles.linkBox}>
              <Text style={styles.linkText} numberOfLines={2}>{link}</Text>
            </View>
            <Text style={styles.countdown}>Expires in {secondsLeft}s</Text>
            <Pressable testID="team-copy-btn" style={styles.actionRow} onPress={copy}>
              <Ionicons name="copy-outline" size={18} color={theme.color.brand} />
              <Text style={styles.actionText}>Copy link</Text>
            </Pressable>
            <Pressable testID="team-whatsapp-btn" style={styles.actionRow} onPress={shareWhatsApp}>
              <Ionicons name="logo-whatsapp" size={18} color="#25D366" />
              <Text style={styles.actionText}>Share via WhatsApp</Text>
            </Pressable>
            <Pressable testID="team-email-btn" style={styles.actionRow} onPress={shareEmail}>
              <Ionicons name="mail-outline" size={18} color={theme.color.brand} />
              <Text style={styles.actionText}>Share via email</Text>
            </Pressable>
          </>
        ) : (
          <PrimaryButton testID="generate-invite-btn" title="Generate invite link" onPress={generate} loading={generating} />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 13, marginBottom: 20, lineHeight: 19 },
  linkBox: { backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border, borderRadius: 12, padding: 14, marginBottom: 8 },
  linkText: { fontSize: 12, color: theme.color.onSurface },
  countdown: { color: theme.color.error, fontWeight: '700', fontSize: 12, marginBottom: 16 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  actionText: { fontWeight: '600', color: theme.color.onSurface },
});
