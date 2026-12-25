import React, { useCallback, useState } from 'react';
import { View, ScrollView, Pressable, Switch, KeyboardAvoidingView, Platform, ActivityIndicator } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Clipboard from 'expo-clipboard';
import { theme, BRAND_COLORS, themed, useThemeMode } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api } from '@/src/api/client';
import { publicShopOrigin, publicShopOriginDisplay } from '@/src/config';
import { notify } from '@/src/utils/alert';
import { pickAndUploadImage } from '@/src/utils/pickAndUploadImage';

export default function StoreSettings() {
  useThemeMode();
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  // Branding / theme
  const [tagline, setTagline] = useState('');
  const [color, setColor] = useState(BRAND_COLORS[0]);
  const [storeTheme, setStoreTheme] = useState<'light' | 'dark'>('light');
  const [headerImageUrl, setHeaderImageUrl] = useState<string | null>(null);
  const [uploadingHeader, setUploadingHeader] = useState(false);
  // Buyer gate
  const [gateEnabled, setGateEnabled] = useState(false);
  const [gateRequired, setGateRequired] = useState(false);
  const [gateTitle, setGateTitle] = useState('');
  const [gateSubtitle, setGateSubtitle] = useState('');
  // Inventory
  const [hideOutOfStock, setHideOutOfStock] = useState(false);

  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const m: any = await api('/me');
    setMe(m);
    const s = m.shop || {};
    setTagline(s.tagline || '');
    setColor(s.bg_color || BRAND_COLORS[0]);
    setStoreTheme(s.theme === 'dark' ? 'dark' : 'light');
    setHeaderImageUrl(s.header_image_url || null);
    setGateEnabled(!!s.gate_enabled);
    setGateRequired(!!s.gate_required);
    setGateTitle(s.gate_title || '');
    setGateSubtitle(s.gate_subtitle || '');
    setHideOutOfStock(!!s.hide_out_of_stock);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const pickHeaderImage = async () => {
    try {
      setUploadingHeader(true);
      const url = await pickAndUploadImage();
      if (url) setHeaderImageUrl(url);
    } catch (e: any) {
      notify('Upload failed', e.message);
    } finally { setUploadingHeader(false); }
  };

  const save = async () => {
    try {
      setSaving(true);
      await api('/me/shop', { method: 'PUT', body: {
        tagline, bg_color: color,
        theme: storeTheme,
        header_image_url: headerImageUrl,
        gate_enabled: gateEnabled,
        gate_required: gateEnabled && gateRequired,
        gate_title: gateTitle,
        gate_subtitle: gateSubtitle,
        hide_out_of_stock: hideOutOfStock,
      }});
      await load();
      notify('Saved', 'Storefront updated successfully.');
    } catch (e: any) {
      notify('Save failed', e.message);
    } finally { setSaving(false); }
  };

  const handle = me?.handle || '';
  const url = `${publicShopOrigin()}/${handle}`;
  const displayUrl = `${publicShopOriginDisplay()}/${handle}`;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Store settings</Text>

          <Pressable testID="store-copy-link" onPress={() => { Clipboard.setStringAsync(url); notify('Copied', 'Storefront link copied to clipboard.'); }} style={[styles.linkBox, { backgroundColor: color + '20' }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 11, color: theme.color.onSurfaceMuted }}>Your public storefront</Text>
              <Text style={{ fontSize: 14, fontWeight: '700', color: theme.color.onSurface }} numberOfLines={1}>{displayUrl}</Text>
            </View>
            <Ionicons name="copy-outline" size={20} color={theme.color.onSurface} />
          </Pressable>

          <Pressable testID="store-preview-btn" onPress={() => router.push('/storefront-preview')} style={styles.previewBtn}>
            <Ionicons name="eye-outline" size={18} color={theme.color.brand} />
            <Text style={{ color: theme.color.brand, fontWeight: '700' }}>Preview buyer view</Text>
          </Pressable>

          <Pressable testID="store-visitors-btn" onPress={() => router.push('/visitors')} style={[styles.previewBtn, { marginTop: 8 }]}>
            <Ionicons name="people-outline" size={18} color={theme.color.brand} />
            <Text style={{ color: theme.color.brand, fontWeight: '700' }}>View visitors / leads</Text>
          </Pressable>

          <Pressable testID="store-metal-rates-btn" onPress={() => router.push('/metal-rates')} style={[styles.previewBtn, { marginTop: 8 }]}>
            <Ionicons name="diamond-outline" size={18} color={theme.color.brand} />
            <Text style={{ color: theme.color.brand, fontWeight: '700' }}>Metal rates (Gold / Silver)</Text>
          </Pressable>

          <Pressable testID="store-payments-btn" onPress={() => router.push('/shop-payments')} style={[styles.previewBtn, { marginTop: 8 }]}>
            <Ionicons name="wallet-outline" size={18} color={theme.color.brand} />
            <Text style={{ color: theme.color.brand, fontWeight: '700' }}>Payments, delivery and GST</Text>
          </Pressable>

          <Text style={styles.section}>Shop appearance</Text>
          <FormField testID="store-tagline-input" label="Tagline" placeholder="Wholesale toy distributor" value={tagline} onChangeText={setTagline} />

          <Text style={styles.label}>Theme</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 18 }}>
            {(['light', 'dark'] as const).map(t => (
              <Pressable key={t} testID={`theme-${t}`} onPress={() => setStoreTheme(t)} style={[styles.themeChip, storeTheme === t && styles.themeChipActive]}>
                <Ionicons name={t === 'light' ? 'sunny-outline' : 'moon-outline'} size={16} color={storeTheme === t ? theme.color.onBrand : theme.color.onSurface} />
                <Text style={{ color: storeTheme === t ? theme.color.onBrand : theme.color.onSurface, fontSize: 13, fontWeight: '600', textTransform: 'capitalize' }}>{t}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>Brand color</Text>
          <Text style={styles.helper}>Used for buttons and prices. Ignored for the header background once a header image is set below.</Text>
          <View style={styles.colors}>
            {BRAND_COLORS.map(c => (
              <Pressable key={c} testID={`color-${c}`} onPress={() => setColor(c)} style={[styles.colorDot, { backgroundColor: c }, color === c && styles.colorActive]} />
            ))}
          </View>

          <Text style={styles.label}>Header background image (optional)</Text>
          <Text style={styles.helper}>Replaces the brand-color header background with this image. Clear it to go back to the color.</Text>
          <Pressable testID="pick-header-image-btn" onPress={pickHeaderImage} style={styles.headerImagePicker}>
            {uploadingHeader ? <ActivityIndicator color={theme.color.brand} /> : headerImageUrl ? (
              <Image source={{ uri: headerImageUrl }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
            ) : (
              <>
                <Ionicons name="image-outline" size={24} color={theme.color.brand} />
                <Text style={{ color: theme.color.brand, fontSize: 12, fontWeight: '600', marginTop: 4 }}>Add header image</Text>
              </>
            )}
          </Pressable>
          {headerImageUrl ? (
            <Pressable testID="clear-header-image-btn" onPress={() => setHeaderImageUrl(null)} style={{ marginBottom: 18 }}>
              <Text style={{ color: theme.color.error, fontSize: 12, fontWeight: '600' }}>Remove header image</Text>
            </Pressable>
          ) : <View style={{ marginBottom: 18 }} />}

          <Text style={styles.section}>Buyer details popup</Text>
          <Text style={styles.helper}>Ask visitors for their name & mobile before they browse.</Text>
          <View style={styles.toggleCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>Show popup on landing</Text>
              <Text style={styles.toggleSub}>A modal asks visitors for name + mobile.</Text>
            </View>
            <Switch testID="gate-toggle" value={gateEnabled} onValueChange={setGateEnabled} />
          </View>
          {gateEnabled ? (
            <>
              <View style={styles.toggleCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.toggleTitle}>Make it mandatory</Text>
                  <Text style={styles.toggleSub}>Visitors must fill the form to view your catalog.</Text>
                </View>
                <Switch testID="gate-required-toggle" value={gateRequired} onValueChange={setGateRequired} />
              </View>
              <FormField testID="gate-title-input" label="Popup title (optional)" placeholder="Welcome!" value={gateTitle} onChangeText={setGateTitle} />
              <FormField testID="gate-subtitle-input" label="Popup message (optional)" placeholder="Please share your name and mobile to view this catalog." value={gateSubtitle} onChangeText={setGateSubtitle} multiline numberOfLines={2} style={{ height: 72, paddingTop: 12 }} />
            </>
          ) : null}

          <Text style={styles.section}>Inventory</Text>
          <View style={styles.toggleCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.toggleTitle}>Hide out-of-stock products</Text>
              <Text style={styles.toggleSub}>Buyers won&apos;t see them on your storefront at all, instead of seeing them marked unavailable.</Text>
            </View>
            <Switch testID="hide-out-of-stock-toggle" value={hideOutOfStock} onValueChange={setHideOutOfStock} />
          </View>

          <View style={{ height: 12 }} />
          <PrimaryButton testID="store-save-btn" title="Save changes" onPress={save} loading={saving} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  title: { fontSize: 28, fontWeight: '700', marginBottom: 16 },
  linkBox: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 14, marginBottom: 10 },
  previewBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 12, backgroundColor: theme.color.brandTertiary, alignSelf: 'flex-start', marginBottom: 20 },
  section: { fontSize: 14, fontWeight: '700', marginTop: 8, marginBottom: 6 },
  helper: { fontSize: 12, color: theme.color.onSurfaceMuted, marginBottom: 12 },
  label: { fontSize: 12, color: theme.color.onSurfaceMuted, fontWeight: '600', marginBottom: 8, marginTop: 4 },
  colors: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  colorDot: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: theme.color.border },
  colorActive: { borderColor: theme.color.onSurface },
  themeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surfaceSecondary },
  themeChipActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  headerImagePicker: { height: 120, borderRadius: 16, backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', marginBottom: 6 },
  toggleCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 10 },
  toggleTitle: { fontSize: 14, fontWeight: '700' },
  toggleSub: { color: theme.color.onSurfaceMuted, fontSize: 12, marginTop: 2 },
}));
