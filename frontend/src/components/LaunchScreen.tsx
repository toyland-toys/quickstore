import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, Platform, StyleSheet } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme, useThemeMode } from '@/src/theme';

/** How long the opening screen stays. The first screen loads underneath it. */
const SHOWN_MS = 1000;

const SHOWS = Platform.OS !== 'web';
let finish = () => {};
/** Settles once the opening screen is gone, for anything that would pop up over it. */
export const launched = SHOWS ? new Promise<void>(done => { finish = done; }) : Promise.resolve();

/**
 * The name in the middle and the icon at the bottom, when the app opens.
 * Android's own launch screen allows one picture in the middle, so that shows
 * the same name (see app.json) and this takes over from it in the same place.
 */
export default function LaunchScreen({ ready }: { ready: boolean }) {
  const mode = useThemeMode();
  const insets = useSafeAreaInsets();
  const opacity = useRef(new Animated.Value(1)).current;
  const [seen, setSeen] = useState(false);
  const [gone, setGone] = useState(!SHOWS);

  useEffect(() => {
    const timer = setTimeout(() => setSeen(true), SHOWN_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!ready || !(seen || !SHOWS)) return;
    SplashScreen.hideAsync().catch(() => {});
    Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => { setGone(true); finish(); });
  }, [ready, seen, opacity]);

  if (gone) return null;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.color.surface, alignItems: 'center', justifyContent: 'center', opacity }]}>
      <Image
        source={mode === 'dark' ? require('@/assets/images/splash-name-dark.png') : require('@/assets/images/splash-name.png')}
        style={{ width: 180, height: 180 }} fadeDuration={0} accessibilityLabel="NowSell.Online"
        onLoadEnd={() => { SplashScreen.hideAsync().catch(() => {}); }}
      />
      <Image source={require('@/assets/images/logo.png')} style={{ position: 'absolute', bottom: insets.bottom + 40, width: 64, height: 64 }} fadeDuration={0} />
    </Animated.View>
  );
}
