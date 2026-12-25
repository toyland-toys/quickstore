import React, { useEffect, useState } from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api, setToken } from '@/src/api/client';

export default function TeamJoin() {
  useThemeMode();
  const router = useRouter();
  const { token } = useLocalSearchParams<{ token?: string }>();
  const [status, setStatus] = useState<'working' | 'error'>('working');
  const [message, setMessage] = useState('');

  useEffect(() => {
    (async () => {
      if (!token) { setStatus('error'); setMessage('This link is missing its invite token.'); return; }
      try {
        const r: any = await api('/team/redeem', { method: 'POST', auth: false, body: { token } });
        await setToken(r.token);
        const me: any = await api('/me');
        if (!me.has_pin) router.replace('/onboarding/pin-setup');
        else if (!me.handle) router.replace('/onboarding/handle');
        else router.replace('/(tabs)');
      } catch (e: any) {
        setStatus('error');
        setMessage(e.message || 'This link is invalid or has expired.');
      }
    })();
  }, [token, router]);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.body}>
        {status === 'working' ? (
          <>
            <ActivityIndicator color={theme.color.brand} size="large" />
            <Text style={styles.text}>Signing you in…</Text>
          </>
        ) : (
          <>
            <Ionicons name="alert-circle-outline" size={48} color={theme.color.error} />
            <Text style={[styles.text, { color: theme.color.error, fontWeight: '700' }]}>{message}</Text>
            <Text style={styles.sub}>Ask whoever shared this link to generate a new one -- each link works only once, for 5 minutes.</Text>
            <View style={{ height: 20 }} />
            <PrimaryButton testID="team-join-retry-btn" title="Go to sign in" onPress={() => router.replace('/onboarding/phone')} />
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  text: { marginTop: 16, fontSize: 15, textAlign: 'center' },
  sub: { marginTop: 8, fontSize: 13, color: theme.color.onSurfaceMuted, textAlign: 'center' },
}));
