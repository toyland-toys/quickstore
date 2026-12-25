import React, { useCallback, useState } from 'react';
import { View, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api } from '@/src/api/client';
import { notify } from '@/src/utils/alert';

export default function MetalRates() {
  useThemeMode();
  const router = useRouter();
  const [gold, setGold] = useState('');
  const [silver, setSilver] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me: any = await api('/me');
      setGold(String(me.metal_rates?.gold_per_gram ?? ''));
      setSilver(String(me.metal_rates?.silver_per_gram ?? ''));
      setUpdatedAt(me.metal_rates?.updated_at || null);
    } catch (e: any) {
      notify('Could not load rates', e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const save = async () => {
    const g = parseFloat(gold);
    const s = parseFloat(silver);
    if (isNaN(g) || g < 0 || isNaN(s) || s < 0) {
      notify('Invalid rate', 'Enter valid, non-negative rates for both metals.');
      return;
    }
    setSaving(true);
    try {
      const r: any = await api('/me/metal-rates', { method: 'PUT', body: { gold_per_gram: g, silver_per_gram: s } });
      setUpdatedAt(r.updated_at);
      notify('Saved', 'Every jewellery product is now priced off these rates.');
    } catch (e: any) {
      notify('Could not save rates', e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={styles.header}>
          <Pressable testID="metal-rates-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
          <Text style={styles.title}>Metal rates</Text>
          <View style={{ width: 26 }} />
        </View>
        {loading ? (
          <ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} />
        ) : (
          <View style={{ padding: 20 }}>
            <Text style={styles.helper}>
              Set today&apos;s rate per gram. Every jewellery product&apos;s displayed price updates immediately, everywhere -- no need to edit products one by one.
            </Text>
            <FormField testID="gold-rate-input" label="Gold (₹ per gram)" value={gold} onChangeText={setGold} keyboardType="numeric" placeholder="6500" />
            <FormField testID="silver-rate-input" label="Silver (₹ per gram)" value={silver} onChangeText={setSilver} keyboardType="numeric" placeholder="85" />
            {updatedAt ? <Text style={styles.updatedAt}>Last updated {new Date(updatedAt).toLocaleString()}</Text> : null}
            <PrimaryButton testID="save-metal-rates-btn" title="Save rates" onPress={save} loading={saving} />
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 13, marginBottom: 20, lineHeight: 19 },
  updatedAt: { color: theme.color.onSurfaceMuted, fontSize: 12, marginBottom: 16 },
}));
