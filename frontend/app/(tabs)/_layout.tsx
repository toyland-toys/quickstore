import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { Tabs, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { CATALOG_PATH, peek } from '@/src/api/cache';
import { thumb } from '@/src/utils/thumb';
import { Text, useT } from '@/src/i18n';
import { money, useRole } from '@/src/session';
import { listenForPush, registerPush } from '@/src/push';

const CHECK_EVERY_MS = 30_000;

/** Fetches what the next taps will need, once home has had its turn. */
function useFetchAhead() {
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const path of ['/groups', '/product-types', '/orders?status=Pending&limit=30&offset=0']) if (!peek(path)) api(path).catch(() => {});
      api(CATALOG_PATH).then((r: any) => {
        const pictures = r.items.slice(0, 10).map((p: any) => p.image_urls?.[0]).filter(Boolean).map((u: string) => thumb(u, 200));
        if (pictures.length) Image.prefetch(pictures);
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(timer);
  }, []);
}

/** The number on the Orders tab, and the order that arrived while the app was open. */
function useNewOrders() {
  const [pending, setPending] = useState(0);
  const [arrived, setArrived] = useState<any>(null);
  const last = useRef<string | null | undefined>(undefined);

  const check = useCallback(async () => {
    if (AppState.currentState !== 'active') return;
    try {
      const r: any = await api('/orders/summary');
      setPending(r.pending);
      const id = r.latest?.created_at ?? null;
      // The first check only learns where things stand.
      if (last.current !== undefined && id && id > (last.current || '')) {
        setArrived(r.latest);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      last.current = id;
    } catch {}
  }, []);

  useEffect(() => {
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    const app = AppState.addEventListener('change', s => { if (s === 'active') check(); });
    return () => { clearInterval(timer); app.remove(); };
  }, [check]);
  return { pending, arrived, clear: () => setArrived(null), check };
}

export default function TabsLayout() {
  useThemeMode();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const role = useRole();
  const t = useT();
  const { pending, arrived, clear, check } = useNewOrders();
  // With notifications on, the phone shows its own banner, so ours stays out of the way.
  const [push, setPush] = useState(false);
  useFetchAhead();
  useEffect(() => { registerPush().then(setPush); }, []);
  // This screen only exists once the PIN is in, so a tapped notification never skips it.
  useEffect(() => listenForPush(id => router.push({ pathname: '/order/[id]', params: { id } }), check), [router, check]);
  // height:78/paddingTop:8 unchanged from the original; paddingBottom dropped
  // from 22 to 12 -- confirmed by direct inspection that the label/icon were
  // being clipped by insufficient room inside the fixed-height bar (78 - 8 -
  // 22 = 48px of content room), not by anything overlapping it from outside.
  // 78 - 8 - 12 = 58px fixed that. insets.bottom is still added on top so a
  // device with a home indicator (notched iPhones) gets extra clearance
  // beyond this, without shrinking the base that fixed the clipping.
  const insetBottom = Math.max(0, insets.bottom);
  const icon = (name: 'home' | 'pricetags' | 'receipt' | 'storefront') =>
    function TabIcon({ color, focused }: { color: string; focused: boolean }) {
      return <Ionicons name={focused ? name : `${name}-outline`} size={22} color={color} />;
    };

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenListeners={{ focus: check }}
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: theme.color.brand,
          tabBarInactiveTintColor: theme.color.inactive,
          tabBarStyle: {
            backgroundColor: theme.color.surfaceSecondary,
            borderTopColor: theme.color.border,
            height: 78 + insetBottom,
            paddingTop: 8,
            paddingBottom: 12 + insetBottom,
          },
          tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
          tabBarBadgeStyle: { backgroundColor: theme.color.brand, fontSize: 11 },
        }}
      >
        <Tabs.Screen name="index" options={{ title: t('Home'), tabBarIcon: icon('home') }} />
        <Tabs.Screen name="catalog" options={{ title: t('Catalog'), tabBarIcon: icon('pricetags') }} />
        <Tabs.Screen name="orders" options={{ title: t('Orders'), tabBarIcon: icon('receipt'), tabBarBadge: pending ? (pending > 99 ? '99+' : pending) : undefined }} />
        <Tabs.Screen name="store" options={{ title: t('Store'), tabBarIcon: icon('storefront'), href: role === 'staff' ? null : undefined }} />
      </Tabs>
      {arrived && !push ? (
        <Pressable
          testID="new-order-banner" accessibilityRole="alert" style={[styles.banner, { top: insets.top + 8 }]}
          onPress={() => { clear(); router.push({ pathname: '/order/[id]', params: { id: arrived.id } }); }}
        >
          <Ionicons name="receipt" size={20} color={theme.color.onSurfaceInverse} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.bannerTitle}>{`New order #${arrived.order_no}`}</Text>
            <Text raw style={styles.bannerSub} numberOfLines={1}>{arrived.buyer_name} · {money(arrived.total)}</Text>
          </View>
          <Pressable accessibilityLabel="Dismiss" hitSlop={10} onPress={clear}><Ionicons name="close" size={20} color={theme.color.onSurfaceInverse} /></Pressable>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  banner: { position: 'absolute', left: 12, right: 12, maxWidth: 480, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: theme.color.surfaceInverse, borderRadius: 16, padding: 14, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
  bannerTitle: { color: theme.color.onSurfaceInverse, fontWeight: '700', fontSize: 15 },
  bannerSub: { color: theme.color.onSurfaceInverse, fontSize: 13, marginTop: 1 },
}));
