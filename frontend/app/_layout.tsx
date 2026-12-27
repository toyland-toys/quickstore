import React, { useEffect, useState } from 'react';
import { Stack, useRouter, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';

import LaunchScreen from '@/src/components/LaunchScreen';
import { useIconFonts } from '@/src/hooks/use-icon-fonts';
import { loadToken } from '@/src/api/client';
import { loadCache } from '@/src/api/cache';
import { loadLanguage } from '@/src/i18n';
import { loadTheme, theme, useThemeMode } from '@/src/theme';

// The native splash stays until LaunchScreen takes over, and that covers the
// app until icon fonts register.
// Required because @expo/vector-icons' componentDidMount fallback fires
// Font.loadAsync against a broken vendor path if any <Icon> mounts before
// the family is registered — which throws on Android Expo Go.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const mode = useThemeMode();
  const [themed, setThemed] = useState(false);
  const [loaded, error] = useIconFonts();
  const [ready, setReady] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  // Nothing is drawn before the saved theme is known, so dark mode never opens with a white flash.
  useEffect(() => { loadTheme().finally(() => setThemed(true)); }, []);
  useEffect(() => { SystemUI.setBackgroundColorAsync(theme.color.surface).catch(() => {}); }, [mode]);

  useEffect(() => {
    if (themed && (loaded || error)) {
      (async () => {
        const [t] = await Promise.all([loadToken(), loadLanguage(), loadCache()]);
        setReady(true);
        // /admin is the app-owner panel, gated by its own separate PIN (see
        // admin.tsx) -- not a seller session. Without this, loading it as a
        // fresh URL (rather than reaching it via the in-app gear icon) always
        // got redirected away before it could render, since this effect
        // otherwise always sends a fresh page load to onboarding/pin-lock
        // regardless of which URL was actually requested.
        // /team-join is a one-time invite link (see team-access.tsx /
        // team-join.tsx) opened fresh from an email/WhatsApp message, often
        // with no local session at all -- same reasoning applies.
        if (pathname === '/admin' || pathname === '/team-join') return;
        if (!t) router.replace('/onboarding/phone');
        else router.replace('/pin-lock');
      })();
    }
  }, [loaded, error, themed]);

  if (!themed) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        {(loaded || error) && <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.color.surface } }} />}
        <LaunchScreen ready={ready} />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
