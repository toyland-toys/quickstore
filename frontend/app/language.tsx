import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Switch, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Screen, ui } from '@/src/components/ui';
import { BUILT_IN, LanguageOption, Text, fetchLanguages, setLanguage, useLanguage } from '@/src/i18n';
import { useRole, useSession } from '@/src/session';
import { notify } from '@/src/utils/alert';

/** The app's own language, then the language of the shop buyers see. Also
 *  opened from the sign-up screen, where there is no shop yet. */
export default function LanguageScreen() {
  useThemeMode();
  const current = useLanguage();
  const [options, setOptions] = useState<LanguageOption[]>(BUILT_IN);
  const [busy, setBusy] = useState('');
  const shop = useSession()?.shop;
  const role = useRole();

  useFocusEffect(useCallback(() => {
    fetchLanguages().then(setOptions).catch(() => {}); // the built-in ones still work offline
  }, []));

  const choose = async (option: LanguageOption) => {
    setBusy(option.code);
    try { await setLanguage(option); } catch (e: any) { notify('Could not change the language', e.message); } finally { setBusy(''); }
  };

  return (
    <Screen title="Language">
      <ScrollView contentContainerStyle={ui.body}>
        <Text style={[ui.section, { marginTop: 0 }]}>App language</Text>
        {options.map(l => (
          <Pressable key={l.code} testID={`language-${l.code}`} accessibilityRole="radio" accessibilityState={{ checked: current === l.code }} style={[ui.card, ui.row, { padding: 18 }]} onPress={() => choose(l)}>
            <Text raw style={ui.cardTitle}>{l.name}</Text>
            {busy === l.code ? <ActivityIndicator color={theme.color.brand} /> : current === l.code ? <Ionicons name="checkmark-circle" size={22} color={theme.color.brand} /> : null}
          </Pressable>
        ))}
        <Text style={ui.sub}>This changes the app on this device. Your shop, and what you type, stay as they are.</Text>
        {shop && role !== 'staff' ? <ShopLanguage key={`${shop.language}-${shop.buyer_languages}`} shop={shop} options={options} /> : null}
      </ScrollView>
    </Screen>
  );
}

function ShopLanguage({ shop, options }: { shop: any; options: LanguageOption[] }) {
  useThemeMode();
  const [main, setMain] = useState<string>(shop.language || 'en');
  const [others, setOthers] = useState<string[]>(shop.buyer_languages || []);
  const [saving, setSaving] = useState(false);
  const live = (code: string) => options.some(o => o.code === code);

  const save = async () => {
    setSaving(true);
    try {
      await api('/me/shop', { method: 'PUT', body: { language: live(main) ? main : 'en', buyer_languages: others.filter(c => c !== main && live(c)) } });
      await api('/me');
      notify('Saved', 'Your shop page is updated.');
    } catch (e: any) { notify('Save failed', e.message); } finally { setSaving(false); }
  };

  return (
    <>
      <Text style={ui.section}>Shop language</Text>
      <Text style={[ui.sub, { marginBottom: 12 }]}>The words on your shop page and order pages. Product names and descriptions stay as you typed them.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map(o => (
          <Pressable key={o.code} testID={`shop-language-${o.code}`} accessibilityRole="radio" accessibilityState={{ checked: main === o.code }} onPress={() => setMain(o.code)} style={[ui.chip, main === o.code && ui.chipActive]}>
            <Text raw style={[ui.chipText, main === o.code && { color: theme.color.onBrand }]}>{o.name}</Text>
          </Pressable>
        ))}
      </View>
      {options.length > 1 ? (
        <>
          <Text style={[ui.label, { marginTop: 20 }]}>Buyers can also choose</Text>
          {options.filter(o => o.code !== main).map(o => (
            <View key={o.code} style={[ui.row, { alignItems: 'center', paddingVertical: 8 }]}>
              <Text raw style={{ fontSize: 15 }}>{o.name}</Text>
              <Switch testID={`buyer-language-${o.code}`} accessibilityLabel={o.name} value={others.includes(o.code)} onValueChange={on => setOthers(cur => (on ? [...cur, o.code] : cur.filter(c => c !== o.code)))} />
            </View>
          ))}
          <Text style={[ui.sub, { marginBottom: 16 }]}>Add a language to show buyers a language menu at the top of your shop.</Text>
        </>
      ) : null}
      <PrimaryButton testID="shop-language-save" title="Save shop language" loading={saving} onPress={save} />
    </>
  );
}
