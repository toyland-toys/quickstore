import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Switch, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { theme, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Screen, ui } from '@/src/components/ui';
import { English, Text } from '@/src/i18n';
import { confirmAction, notify } from '@/src/utils/alert';
import { download } from '@/src/utils/download';
import { pickCsv } from '@/src/utils/pickCsv';

const sheet = (language?: string) => download(() => adminApi('/admin/exports', { method: 'POST', body: { kind: 'labels', language } }));
const STEPS = [
  'Add the language below.',
  'Download its sheet and open it in Google Sheets or Excel.',
  'Fill in the Translation column only. Keep marks such as {0} exactly as they are.',
  'Save or download it as CSV (in Excel, choose "CSV UTF-8"), then tap Upload.',
  'Check how much is translated, then turn the language on.',
];

export default function AdminLanguages() {
  useThemeMode();
  const [items, setItems] = useState<any[] | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');
  const [check, setCheck] = useState<any>(null);

  const load = useCallback(async () => {
    try { setItems(await adminApi('/admin/languages')); } catch (e: any) { setItems([]); notify('Could not load languages', e.message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const act = async (key: string, request: () => Promise<any>) => {
    setBusy(key);
    try { await request(); return true; } catch (e: any) { notify('That did not work', e.message); return false; } finally { setBusy(''); load(); }
  };
  const add = async () => {
    if (await act('add', () => adminApi('/admin/languages', { method: 'POST', body: { code, name } }))) { setCode(''); setName(''); }
  };
  const upload = (l: any) => act(l.code, async () => {
    const file = await pickCsv();
    if (!file) return;
    const result = await adminApi(`/admin/languages/${l.code}/upload`, { method: 'POST', body: { csv: file.csv, dry_run: true } });
    setCheck({ ...result, csv: file.csv, file: file.name, code: l.code });
  });
  const confirm = () => act(check.code, async () => {
    await adminApi(`/admin/languages/${check.code}/upload`, { method: 'POST', body: { csv: check.csv, dry_run: false } });
    setCheck(null);
  });

  return (
    <English>
      <Screen title="Languages">
        <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
          <View style={ui.card}>
            <Text style={ui.cardTitle}>How to add a language</Text>
            {STEPS.map((s, i) => <Text key={s} style={[ui.sub, { marginTop: 8, fontSize: 13 }]}>{i + 1}. {s}</Text>)}
            <Pressable testID="labels-blank" style={[ui.btn, { marginTop: 14 }]} onPress={() => sheet()}><Text style={ui.btnText}>Download the empty label sheet</Text></Pressable>
          </View>

          {items === null ? <ActivityIndicator color={theme.color.brand} /> : items.map(l => (
            <View key={l.code} testID={`lang-${l.code}`} style={ui.card}>
              <View style={[ui.row, { alignItems: 'center' }]}>
                <Text style={ui.cardTitle}>{l.name} ({l.code})</Text>
                <Switch testID={`lang-on-${l.code}`} accessibilityLabel={l.name} value={l.enabled} disabled={l.code === 'en' || !!busy} onValueChange={enabled => { act(l.code, () => adminApi(`/admin/languages/${l.code}`, { method: 'PUT', body: { enabled } })); }} />
              </View>
              {l.code === 'en' ? <Text style={ui.sub}>The original text. Anything not translated shows in English.</Text> : (
                <>
                  <Text testID={`lang-done-${l.code}`} style={ui.sub}>Seller app {l.app_done} of {l.app_total} · Shop pages {l.shop_done} of {l.shop_total}</Text>
                  <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.color.surfaceTertiary, marginTop: 8 }}>
                    <View style={{ height: 6, borderRadius: 3, backgroundColor: theme.color.brand, width: `${((l.app_done + l.shop_done) / (l.app_total + l.shop_total)) * 100}%` }} />
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
                    <Pressable testID={`lang-sheet-${l.code}`} style={[ui.btn, { flex: 1 }]} onPress={() => sheet(l.code)}><Text style={ui.btnText}>Download sheet</Text></Pressable>
                    <Pressable testID={`lang-upload-${l.code}`} style={[ui.btn, { flex: 1 }]} disabled={!!busy} onPress={() => upload(l)}><Text style={ui.btnText}>{busy === l.code ? 'Working…' : 'Upload'}</Text></Pressable>
                  </View>
                  {check?.code === l.code ? (
                    <View style={{ marginTop: 14, gap: 4 }}>
                      <Text style={ui.label}>{check.file}</Text>
                      <Text testID="lang-ready" style={{ fontWeight: '700' }}>{check.ready} translations ready</Text>
                      {check.blank ? <Text style={ui.sub}>{check.blank} rows are empty. They keep what they have now, or show in English.</Text> : null}
                      {check.unknown ? <Text style={ui.sub}>{check.unknown} rows were ignored because their English text was changed or is no longer used.</Text> : null}
                      {check.problems.length ? <Text style={{ color: theme.color.error, fontWeight: '700', marginTop: 8 }}>{check.problems.length} rows will be skipped:</Text> : null}
                      {check.problems.slice(0, 20).map((p: any) => <Text key={p.row} style={ui.sub}>Row {p.row}, “{p.english}”: {p.error}</Text>)}
                      {check.problems.length > 20 ? <Text style={ui.sub}>and {check.problems.length - 20} more</Text> : null}
                      <View style={{ height: 8 }} />
                      <PrimaryButton testID="lang-save" title={`Save ${check.ready} translations`} disabled={!check.ready} loading={busy === l.code} onPress={confirm} />
                      <PrimaryButton variant="ghost" title="Cancel" onPress={() => setCheck(null)} />
                    </View>
                  ) : null}
                  {l.built_in ? null : (
                    <Pressable testID={`lang-delete-${l.code}`} hitSlop={10} style={{ marginTop: 14 }} onPress={() => confirmAction(`Delete ${l.name}?`, 'Its translations are removed, and anyone using it goes back to English. Download the sheet first if you may need it again.', { text: 'Delete', style: 'destructive', onPress: () => { act(l.code, () => adminApi(`/admin/languages/${l.code}`, { method: 'DELETE' })); } })}>
                      <Text style={[ui.link, { color: theme.color.error }]}>Delete</Text>
                    </Pressable>
                  )}
                </>
              )}
            </View>
          ))}

          <Text style={ui.section}>Add a language</Text>
          <View style={ui.card}>
            <FormField testID="lang-name" label="Name, as its speakers write it" placeholder="ગુજરાતી" value={name} onChangeText={setName} maxLength={40} />
            <FormField testID="lang-code" label="Two-letter code (gu Gujarati, ta Tamil, mr Marathi, bn Bengali)" placeholder="gu" autoCapitalize="none" autoCorrect={false} value={code} onChangeText={setCode} maxLength={12} />
            <PrimaryButton testID="lang-add" title="Add language" loading={busy === 'add'} onPress={add} />
          </View>
        </ScrollView>
      </Screen>
    </English>
  );
}
