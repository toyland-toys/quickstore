import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable } from 'react-native';
import { Text } from '@/src/i18n';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api, clearToken, forgetPin, keptPin, rememberPin } from '@/src/api/client';
import { biometricsOn, offerBiometrics, unlockWithBiometrics } from '@/src/biometrics';
import { launched } from '@/src/components/LaunchScreen';
import { startHome } from '@/src/api/ahead';
import { peek } from '@/src/api/cache';

const KEYS = ['1','2','3','4','5','6','7','8','9','','0','del'];

const checkPin = (pin: string) => api('/auth/verify-pin', { method: 'POST', body: { pin } });

/** Signed out from another device, or removed from the team. */
async function leaveIfSignedOut(e: any) {
  if (e.status !== 401) return;
  await clearToken();
  router.replace('/onboarding/phone');
}

/** After a quick unlock the server turned the PIN down: it was changed or
 *  cleared elsewhere. With no connection there's no answer, and the app stays open. */
async function lockAgain(e: any) {
  if (e.message === 'Wrong PIN') { await forgetPin(); router.replace('/pin-lock'); }
  else if (e.message === 'PIN not set') { await forgetPin(); router.replace('/onboarding/pin-setup'); }
  else await leaveIfSignedOut(e);
}

export default function PinLock() {
  useThemeMode();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string | null>(null);

  // Home starts loading now, so it's ready by the time the PIN is typed. The
  // same reply tells us when no PIN will help.
  useEffect(() => {
    startHome().then(({ me }) => { if (!me.has_pin) router.replace('/onboarding/pin-setup'); }).catch(leaveIfSignedOut);
  }, []);

  const enter = async () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    const me = peek('/me') || await api('/me');
    router.replace(me.handle ? '/(tabs)' : '/onboarding/handle');
  };

  // Asked for as soon as the screen opens; the button brings it back.
  const [biometrics, setBiometrics] = useState(false);
  const withBiometrics = async () => {
    const { ok, locked } = await unlockWithBiometrics();
    if (locked) setErr('Too many tries. Use your PIN.');
    if (!ok) return;
    try {
      await enter();
      const pin = await keptPin();
      if (pin) checkPin(pin).catch(lockAgain);
    } catch (e: any) { setErr(e.message); }
  };
  useEffect(() => {
    biometricsOn().then(async on => {
      setBiometrics(on);
      await launched;
      if (on) unlock.current();
    });
  }, []);
  const unlock = useRef(withBiometrics);
  unlock.current = withBiometrics;

  const press = async (k: string) => {
    Haptics.selectionAsync().catch(() => {});
    setErr(null);
    if (k === 'del') return setPin(p => p.slice(0, -1));
    if (!k || pin.length >= 4) return;
    const next = pin + k;
    setPin(next);
    if (next.length < 4) return;
    try {
      const kept = (await keptPin()) === next;
      // A PIN that doesn't match the one kept here may have been changed on
      // another phone, so the server has the last word.
      if (!kept) await checkPin(next);
      await enter();
      if (kept) checkPin(next).catch(lockAgain);
      else await rememberPin(next);
      offerBiometrics();
    } catch (e: any) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      if (e.message === 'PIN not set') { router.replace('/onboarding/pin-setup'); return; }
      setErr(e.message);
      setPin('');
    }
  };

  const logout = async () => {
    await clearToken();
    router.replace('/onboarding/phone');
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.body}>
        <View style={styles.logoCircle}><Ionicons name="lock-closed" size={28} color={theme.color.brand} /></View>
        <Text style={styles.title}>Enter your PIN</Text>
        <View style={styles.dots}>
          {[0,1,2,3].map(i => (
            <View key={i} testID={`lock-dot-${i}`} style={[styles.dot, pin.length > i && styles.dotFill]} />
          ))}
        </View>
        {err ? <Text style={styles.err}>{err}</Text> : <View style={{ height: 18 }} />}
        <View style={styles.pad}>
          {KEYS.map((k, idx) => (
            <Pressable
              key={idx}
              testID={`lock-key-${k || 'spacer'}`}
              onPress={() => (k ? press(k) : unlock.current())}
              disabled={!k && !biometrics}
              accessibilityLabel={k ? undefined : 'Unlock with fingerprint or face'}
              style={({ pressed }) => [styles.key, pressed && (k || biometrics) && { backgroundColor: theme.color.surfaceTertiary }]}
            >
              {k === 'del' ? <Ionicons name="backspace-outline" size={26} color={theme.color.onSurface} /> : k ? <Text style={styles.keyText}>{k}</Text> : biometrics ? <Ionicons name="finger-print" size={30} color={theme.color.brand} /> : null}
            </Pressable>
          ))}
        </View>
        <Pressable testID="lock-logout-btn" onPress={logout} style={{ padding: 12 }}>
          <Text style={{ color: theme.color.onSurfaceMuted, fontSize: 13 }}>Sign in with a different number</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  body: { flex: 1, alignItems: 'center', paddingTop: 40 },
  logoCircle: { width: 56, height: 56, borderRadius: 28, backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { fontSize: 22, fontWeight: '700' },
  dots: { flexDirection: 'row', gap: 16, marginTop: 28 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: theme.color.borderStrong },
  dotFill: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  err: { color: theme.color.error, marginTop: 14, fontSize: 13 },
  pad: { flexDirection: 'row', flexWrap: 'wrap', width: 280, marginTop: 18, marginBottom: 8 },
  key: { width: '33.333%', height: 64, alignItems: 'center', justifyContent: 'center', borderRadius: theme.radius.md },
  keyText: { fontSize: 30, fontWeight: '500' },
}));
