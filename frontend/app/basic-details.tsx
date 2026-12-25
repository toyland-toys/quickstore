import React, { useCallback, useState } from 'react';
import { View, ScrollView, Pressable, KeyboardAvoidingView, Platform, ActivityIndicator } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { theme, themed, useThemeMode } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api, clearToken } from '@/src/api/client';
import { notify, confirmAction } from '@/src/utils/alert';
import { pickAndUploadImage } from '@/src/utils/pickAndUploadImage';

export default function BasicDetails() {
  useThemeMode();
  const router = useRouter();
  const [mobileNumber, setMobileNumber] = useState('');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [title, setTitle] = useState('');
  const [currency, setCurrency] = useState('');
  const [email, setEmail] = useState('');
  const [mobile1, setMobile1] = useState('');
  const [mobile2, setMobile2] = useState('');
  const [landline, setLandline] = useState('');
  const [whats, setWhats] = useState('');
  const [address, setAddress] = useState('');
  const [mapsUrl, setMapsUrl] = useState('');
  const [about, setAbout] = useState('');
  const [facebook, setFacebook] = useState('');
  const [instagram, setInstagram] = useState('');
  const [youtube, setYoutube] = useState('');
  const [twitter, setTwitter] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteConfirmMobile, setDeleteConfirmMobile] = useState('');

  const load = useCallback(async () => {
    const m: any = await api('/me');
    const s = m.shop || {};
    setMobileNumber(m.mobile_number);
    setLogoUrl(s.logo_url || null);
    setTitle(s.title || '');
    setCurrency(s.currency || '');
    setEmail(s.email || '');
    setMobile1(s.mobile_primary || m.mobile_number || '');
    setMobile2(s.mobile_secondary || '');
    setLandline(s.landline || '');
    setWhats(s.whatsapp_number || m.mobile_number || '');
    setAddress(s.address || '');
    setMapsUrl(s.maps_url || '');
    setAbout(s.about || '');
    setFacebook(s.facebook_url || '');
    setInstagram(s.instagram_url || '');
    setYoutube(s.youtube_url || '');
    setTwitter(s.twitter_url || '');
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const pickLogo = async () => {
    try {
      setUploadingLogo(true);
      const url = await pickAndUploadImage();
      if (url) setLogoUrl(url);
    } catch (e: any) {
      notify('Upload failed', e.message);
    } finally { setUploadingLogo(false); }
  };

  const save = async () => {
    try {
      setSaving(true);
      await api('/me/shop', { method: 'PUT', body: {
        logo_url: logoUrl,
        title, currency, email,
        mobile_primary: mobile1,
        mobile_secondary: mobile2,
        landline,
        whatsapp_number: whats,
        address,
        maps_url: mapsUrl,
        about,
        facebook_url: facebook,
        instagram_url: instagram,
        youtube_url: youtube,
        twitter_url: twitter,
      }});
      notify('Saved', 'Company details updated.');
    } catch (e: any) {
      notify('Save failed', e.message);
    } finally { setSaving(false); }
  };

  const deleteAccount = () => {
    confirmAction(
      'Delete your account?',
      `This permanently removes your account, catalog, orders, and visitors. Type your mobile number below first: ${mobileNumber}. This cannot be undone.`,
      {
        text: 'Delete my account',
        style: 'destructive',
        onPress: async () => {
          if (deleteConfirmMobile.trim() !== mobileNumber) {
            notify('Mobile number does not match', 'Type your exact mobile number in the field below, then try again.');
            return;
          }
          try {
            await api('/me', { method: 'DELETE', body: { confirm_mobile_number: deleteConfirmMobile.trim() } });
            await clearToken();
            router.replace('/onboarding/phone');
          } catch (e: any) {
            notify('Could not delete account', e.message);
          }
        },
      },
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable testID="basic-details-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
          <Text style={styles.title}>Company details</Text>
          <View style={{ width: 26 }} />
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          <Text style={styles.label}>Logo</Text>
          <Pressable testID="pick-logo-btn" onPress={pickLogo} style={styles.logoPicker}>
            {uploadingLogo ? <ActivityIndicator color={theme.color.brand} /> : logoUrl ? (
              <Image source={{ uri: logoUrl }} style={{ width: '100%', height: '100%', borderRadius: 16 }} contentFit="cover" />
            ) : (
              <>
                <Ionicons name="image-outline" size={26} color={theme.color.brand} />
                <Text style={{ color: theme.color.brand, fontSize: 11, fontWeight: '600', marginTop: 4 }}>Add logo</Text>
              </>
            )}
          </Pressable>

          <FormField testID="company-name-input" label="Company name" placeholder="Zee Toys" value={title} onChangeText={setTitle} />
          <FormField testID="currency-input" label="Currency" placeholder="INR" autoCapitalize="characters" value={currency} onChangeText={setCurrency} />
          <FormField testID="email-input" label="Email" placeholder="you@company.com" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} />
          <FormField testID="phone-input" label="Phone" placeholder="+91…" keyboardType="phone-pad" value={mobile1} onChangeText={setMobile1} />
          <FormField testID="mobile2-input" label="Secondary mobile (optional)" placeholder="+91…" keyboardType="phone-pad" value={mobile2} onChangeText={setMobile2} />
          <FormField testID="landline-input" label="Landline (optional)" placeholder="0731 123 4567" keyboardType="phone-pad" value={landline} onChangeText={setLandline} />
          <FormField testID="whatsapp-input" label="WhatsApp number" placeholder="+91…" keyboardType="phone-pad" value={whats} onChangeText={setWhats} />
          <FormField testID="address-input" label="Address" placeholder="123 Market Rd, Floor 2, Indore, MP 452001" value={address} onChangeText={setAddress} multiline numberOfLines={3} style={{ height: 92, paddingTop: 12 }} />
          <FormField testID="maps-input" label="Google Maps link (optional)" placeholder="https://maps.app.goo.gl/…" autoCapitalize="none" autoCorrect={false} value={mapsUrl} onChangeText={setMapsUrl} />
          <FormField testID="about-input" label="About you" placeholder="A few lines about your business" value={about} onChangeText={setAbout} multiline numberOfLines={4} style={{ height: 110, paddingTop: 12 }} />

          <Text style={styles.section}>Social links</Text>
          <FormField testID="facebook-input" label="Facebook page" placeholder="https://facebook.com/…" autoCapitalize="none" autoCorrect={false} value={facebook} onChangeText={setFacebook} />
          <FormField testID="instagram-input" label="Instagram page" placeholder="https://instagram.com/…" autoCapitalize="none" autoCorrect={false} value={instagram} onChangeText={setInstagram} />
          <FormField testID="youtube-input" label="YouTube channel" placeholder="https://youtube.com/…" autoCapitalize="none" autoCorrect={false} value={youtube} onChangeText={setYoutube} />
          <FormField testID="twitter-input" label="Twitter / X" placeholder="https://x.com/…" autoCapitalize="none" autoCorrect={false} value={twitter} onChangeText={setTwitter} />

          <View style={{ height: 8 }} />
          <PrimaryButton testID="basic-details-save-btn" title="Save changes" onPress={save} loading={saving} />

          <View style={{ height: 40 }} />
          <Text style={styles.dangerLabel}>Danger zone</Text>
          <FormField testID="delete-confirm-mobile-input" label={`Type your mobile number (${mobileNumber}) to confirm`} placeholder={mobileNumber} keyboardType="phone-pad" value={deleteConfirmMobile} onChangeText={setDeleteConfirmMobile} />
          <Pressable testID="delete-account-btn" onPress={deleteAccount}>
            <Text style={styles.deleteText}>Delete Account</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  label: { fontSize: 12, color: theme.color.onSurfaceMuted, fontWeight: '600', marginBottom: 8 },
  section: { fontSize: 14, fontWeight: '700', marginTop: 16, marginBottom: 4 },
  logoPicker: { width: 88, height: 88, borderRadius: 16, backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center', marginBottom: 18, overflow: 'hidden' },
  dangerLabel: { fontSize: 13, fontWeight: '700', color: theme.color.error, marginBottom: 10 },
  deleteText: { color: theme.color.error, fontSize: 12, fontWeight: '700', marginTop: 14, textAlign: 'center' },
}));
