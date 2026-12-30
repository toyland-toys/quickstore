import React, { useCallback, useState } from 'react';
import { View, Pressable, ScrollView, Switch, ActivityIndicator } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api, clearToken } from '@/src/api/client';
import { Support, biometricSupport, biometricsOn, setBiometrics } from '@/src/biometrics';
import { MenuRow, ThemePicker, ui } from '@/src/components/ui';
import { peek } from '@/src/api/cache';
import { PLAN_TITLE } from '@/src/config';
import { useRole } from '@/src/session';
import { unregisterPush } from '@/src/push';

export default function Settings() {
  useThemeMode();
  const router = useRouter();
  const role = useRole();
  const [me, setMe] = useState<any>(() => peek('/me') || null);
  const [unreadCount, setUnreadCount] = useState(() => peek('/notifications')?.unread_count || 0);

  const load = useCallback(async () => {
    const [m, n]: any = await Promise.all([api('/me'), api('/notifications')]);
    setMe(m);
    setUnreadCount(n.unread_count);
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!me) {
    return <SafeAreaView style={styles.safe}><ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} /></SafeAreaView>;
  }

  const shop = me.shop || {};

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="settings-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.title}>Settings</Text>
        <View style={{ width: 26 }} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
        <View style={styles.profileRow}>
          <View style={styles.logo}>
            {shop.logo_url ? <Image source={{ uri: shop.logo_url }} style={{ width: '100%', height: '100%', borderRadius: 14 }} contentFit="cover" /> : <Ionicons name="storefront-outline" size={24} color={theme.color.brand} />}
          </View>
          <View style={{ flex: 1 }}>
            <Text raw style={styles.profileName}>{shop.title || me.handle || 'Your shop'}</Text>
            <Text raw style={styles.profileSub}>{me.member_name || me.mobile_number}</Text>
          </View>
        </View>

        {role === 'staff' ? null : (
          <>
            <MenuRow testID="settings-company-details-btn" icon="business-outline" title="Company details" sub="Logo, name, contact, address, social links" onPress={() => router.push('/basic-details')} />
            <MenuRow testID="settings-shop-payments-btn" icon="wallet-outline" title="Payments, delivery and GST" sub="Your UPI ID, delivery charge and invoices" onPress={() => router.push('/shop-payments')} />
            <MenuRow testID="settings-product-types-btn" icon="pricetags-outline" title="Product Types" sub="Choose which categories (Clothing, Jewellery, ...) you sell" onPress={() => router.push('/product-types')} />
          </>
        )}
        {role === 'owner' ? (
          <>
            <MenuRow testID="settings-team-access-btn" icon="people-outline" title="Team" sub="Add people, choose what they can do, or remove them" onPress={() => router.push('/team-access')} />
            <MenuRow testID="settings-plans-billing-btn" icon="card-outline" title={PLAN_TITLE} sub="Your current plan" onPress={() => router.push('/plans-billing')} />
            <MenuRow testID="settings-custom-domain-btn" icon="globe-outline" title="Custom domain" sub="Use your own domain instead of a NowSell handle (Enterprise)" onPress={() => router.push('/custom-domain')} />
          </>
        ) : null}
        <ThemePicker />
        <MenuRow testID="settings-language-btn" icon="language-outline" title="Language" sub="For the app and your shop" onPress={() => router.push('/language')} />
        <MenuRow testID="settings-support-btn" icon="help-buoy-outline" title="Contact support" sub="WhatsApp us, or email as a backup" onPress={() => router.push('/support')} />
        <MenuRow
          testID="settings-notifications-btn" icon="notifications-outline" title="Notifications" sub="Notes from the NowSell team" onPress={() => router.push('/notifications')}
          right={unreadCount > 0 ? <View style={styles.settingsBadge}><Text style={styles.settingsBadgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text></View> : null}
        />
        {me.prepared ? null : <>
        <MenuRow testID="settings-change-pin-btn" icon="keypad-outline" title="Change app PIN" onPress={() => router.push('/change-pin')} />
        <BiometricSwitch />

        <View style={{ height: 28 }} />
        <Pressable testID="settings-logout-btn" onPress={async () => { await unregisterPush(); await clearToken(); router.replace('/onboarding/phone'); }} style={styles.logoutRow}>
          <Ionicons name="log-out-outline" size={20} color={theme.color.error} />
          <Text style={{ color: theme.color.error, fontWeight: '600' }}>Sign out</Text>
        </Pressable>
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Left out on a phone with no fingerprint reader or Face ID, and in a browser. */
function BiometricSwitch() {
  useThemeMode();
  const [support, setSupport] = useState<Support>('none');
  const [on, setOn] = useState(false);
  useFocusEffect(useCallback(() => {
    biometricSupport().then(setSupport);
    biometricsOn().then(setOn);
  }, []));
  if (support === 'none') return null;
  return (
    <View style={[ui.card, ui.menu]}>
      <Ionicons name="finger-print" size={22} color={theme.color.brand} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={ui.cardTitle}>Unlock with fingerprint or face</Text>
        <Text style={ui.sub}>{support === 'ready' ? 'Your PIN still works too' : "Add a fingerprint or Face ID in your phone's settings first"}</Text>
      </View>
      <Switch testID="settings-biometrics" accessibilityLabel="Unlock with fingerprint or face" value={on} disabled={support !== 'ready'} onValueChange={async (next) => { if (await setBiometrics(next)) setOn(next); }} />
    </View>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 24 },
  logo: { width: 56, height: 56, borderRadius: 14, backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  profileName: { fontSize: 17, fontWeight: '700' },
  profileSub: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 2 },
  settingsBadge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: theme.color.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, marginRight: 8 },
  settingsBadgeText: { color: theme.color.onBrand, fontSize: 11, fontWeight: '700' },
  logoutRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12 },
}));
