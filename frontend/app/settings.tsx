import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { theme } from '@/src/theme';
import { api, clearToken } from '@/src/api/client';

export default function Settings() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [unreadCount, setUnreadCount] = useState(0);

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
            <Text style={styles.profileName}>{shop.title || me.handle || 'Your shop'}</Text>
            <Text style={styles.profileSub}>{me.mobile_number}</Text>
          </View>
        </View>

        <Pressable testID="settings-company-details-btn" onPress={() => router.push('/basic-details')} style={styles.card}>
          <Ionicons name="business-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>View & edit company details</Text>
            <Text style={styles.cardSub}>Logo, name, contact, address, social links</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 12 }} />
        <Pressable testID="settings-product-types-btn" onPress={() => router.push('/product-types')} style={styles.card}>
          <Ionicons name="pricetags-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>Product Types</Text>
            <Text style={styles.cardSub}>Choose which categories (Clothing, Jewellery, ...) you sell</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 12 }} />
        <Pressable testID="settings-team-access-btn" onPress={() => router.push('/team-access')} style={styles.card}>
          <Ionicons name="people-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>Team account access</Text>
            <Text style={styles.cardSub}>Share a 5-minute sign-in link with your team</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 12 }} />
        <Pressable testID="settings-plans-billing-btn" onPress={() => router.push('/plans-billing')} style={styles.card}>
          <Ionicons name="card-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>Plans & Billing</Text>
            <Text style={styles.cardSub}>Your current plan and upgrade options</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 12 }} />
        <Pressable testID="settings-custom-domain-btn" onPress={() => router.push('/custom-domain')} style={styles.card}>
          <Ionicons name="globe-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>Custom domain</Text>
            <Text style={styles.cardSub}>Use your own domain instead of a NowSell handle (Enterprise)</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 12 }} />
        <Pressable testID="settings-support-btn" onPress={() => router.push('/support')} style={styles.card}>
          <Ionicons name="help-buoy-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>Contact support</Text>
            <Text style={styles.cardSub}>WhatsApp us, or email as a backup</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 12 }} />
        <Pressable testID="settings-notifications-btn" onPress={() => router.push('/notifications')} style={styles.card}>
          <Ionicons name="notifications-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>Notifications</Text>
            <Text style={styles.cardSub}>Notes from the NowSell team</Text>
          </View>
          {unreadCount > 0 ? (
            <View style={styles.settingsBadge}>
              <Text style={styles.settingsBadgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
            </View>
          ) : null}
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 12 }} />
        <Pressable testID="settings-change-pin-btn" onPress={() => router.push('/change-pin')} style={styles.card}>
          <Ionicons name="keypad-outline" size={22} color={theme.color.brand} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.cardTitle}>Change app PIN</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.color.onSurfaceMuted} />
        </Pressable>

        <View style={{ height: 28 }} />
        <Pressable testID="settings-logout-btn" onPress={async () => { await clearToken(); router.replace('/onboarding/phone'); }} style={styles.logoutRow}>
          <Ionicons name="log-out-outline" size={20} color={theme.color.error} />
          <Text style={{ color: theme.color.error, fontWeight: '600' }}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 24 },
  logo: { width: 56, height: 56, borderRadius: 14, backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  profileName: { fontSize: 17, fontWeight: '700' },
  profileSub: { color: theme.color.onSurfaceMuted, fontSize: 13, marginTop: 2 },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: theme.color.border },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
  settingsBadge: { minWidth: 20, height: 20, borderRadius: 10, backgroundColor: theme.color.error, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, marginRight: 8 },
  settingsBadgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  logoutRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12 },
});
