import React, { useCallback, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator, Switch } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { api } from '@/src/api/client';
import { notify } from '@/src/utils/alert';

type Catalogue = Record<string, { name: string; variants: any[]; specs: any[] }>;

export default function ProductTypes() {
  useThemeMode();
  const router = useRouter();
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [enabled, setEnabled] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cat, me] = await Promise.all([api('/product-types', { auth: false }), api('/me')]);
      setCatalogue(cat);
      setEnabled((me.enabled_product_types || []).filter((t: string) => t !== 'default'));
    } catch (e: any) {
      notify('Could not load product types', e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const toggle = (key: string, value: boolean) => {
    setEnabled(curr => value ? [...curr, key] : curr.filter(k => k !== key));
  };

  const save = async () => {
    setSaving(true);
    try {
      await api('/me/product-types', { method: 'PUT', body: { enabled_types: enabled } });
      notify('Saved', 'Add Product will now offer these categories.');
    } catch (e: any) {
      notify('Could not save', e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="product-types-back" onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.title}>Product Types</Text>
        <View style={{ width: 26 }} />
      </View>
      {loading || !catalogue ? (
        <ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60 }}>
          <Text style={styles.helper}>
            Every account can always add plain products. Turn on a category below to also get its
            own fields (size, color, warranty, and so on) when adding a product of that kind.
          </Text>
          {Object.entries(catalogue).filter(([key]) => key !== 'default').map(([key, def]) => (
            <View key={key} style={styles.card} testID={`product-type-${key}`}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>{def.name}</Text>
                <Text style={styles.cardSub} numberOfLines={2}>
                  {[...def.variants, ...def.specs].map(f => f.label).join(', ')}
                </Text>
              </View>
              <Switch
                testID={`product-type-toggle-${key}`}
                value={enabled.includes(key)}
                onValueChange={(v) => toggle(key, v)}
              />
            </View>
          ))}
          <View style={{ height: 12 }} />
          <PrimaryButton testID="product-types-save-btn" title="Save" onPress={save} loading={saving} />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  helper: { color: theme.color.onSurfaceMuted, fontSize: 13, marginBottom: 18, lineHeight: 19 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: theme.color.surfaceSecondary, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 10 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  cardSub: { color: theme.color.onSurfaceMuted, fontSize: 11, marginTop: 2 },
}));
