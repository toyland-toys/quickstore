import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { theme, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { PLAN_TITLE, apiUrl } from '@/src/config';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Screen, ui } from '@/src/components/ui';
import { Text } from '@/src/i18n';
import { money } from '@/src/session';
import { pickCsv } from '@/src/utils/pickCsv';
import { notify } from '@/src/utils/alert';
import { download } from '@/src/utils/download';

export default function BulkUpload() {
  useThemeMode();
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [check, setCheck] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const send = async (csv: string, dry: boolean) => {
    setBusy(true);
    try {
      const r: any = await api('/products/import', { method: 'POST', body: { csv, dry_run: dry } });
      if (dry) { setCheck(r); return; }
      notify('Products added', r.added === 1 ? '1 product is now in your catalog.' : `${r.added} products are now in your catalog.`);
      router.replace('/(tabs)/catalog');
    } catch (e: any) {
      if (dry) { setFile(null); setCheck(null); }
      notify('Could not upload', e.message);
    } finally { setBusy(false); }
  };

  const pick = async () => {
    try {
      const picked = await pickCsv();
      if (!picked) return;
      setFile(picked); setCheck(null);
      await send(picked.csv, true);
    } catch (e: any) { notify('Could not read that file', e.message); }
  };

  const tooMany = check && check.room !== null && check.ready > check.room;
  return (
    <Screen title="Upload many products">
      <ScrollView contentContainerStyle={ui.body}>
        <View style={ui.card}>
          <Text style={ui.cardTitle}>1. Fill in the sheet</Text>
          <Text style={[ui.sub, { marginBottom: 12 }]}>Open the example in Excel or Google Sheets, put one product on each row, and save it as CSV. Only title and price are required. Up to 1,000 rows.</Text>
          <PrimaryButton testID="bulk-template" variant="secondary" title="Get the example sheet" onPress={() => download(async () => ({ url: apiUrl('/api/product-upload-template.csv') }))} />
        </View>
        <View style={ui.card}>
          <Text style={ui.cardTitle}>2. Choose your file</Text>
          <Text style={[ui.sub, { marginBottom: 12 }]}>We check it first. Nothing is added until you say so.</Text>
          <PrimaryButton testID="bulk-pick" title={file ? 'Choose another file' : 'Choose CSV file'} loading={busy && !check} onPress={pick} />
        </View>
        {file && check ? (
          <View style={ui.card}>
            <Text raw style={ui.label}>{file.name}</Text>
            <Text testID="bulk-ready" style={ui.cardTitle}>{check.ready === 1 ? '1 product ready to add' : `${check.ready} products ready to add`}</Text>
            {check.preview.map((p: any, i: number) => <Text raw key={i} numberOfLines={1} style={ui.sub}>{p.title} · {money(p.price)}{p.group ? ` · ${p.group}` : ''}</Text>)}
            {check.errors.length ? (
              <View style={{ marginTop: 14 }}>
                <Text style={{ color: theme.color.error, fontWeight: '700' }}>{check.errors.length === 1 ? '1 row has a problem and will be skipped' : `${check.errors.length} rows have a problem and will be skipped`}</Text>
                {check.errors.slice(0, 20).map((e: any) => <Text raw key={e.row} style={ui.sub}>{e.row}. {e.title ? `${e.title}: ` : ''}{e.error}</Text>)}
                {check.errors.length > 20 ? <Text style={ui.sub}>{`and ${check.errors.length - 20} more`}</Text> : null}
              </View>
            ) : null}
            {tooMany ? <Text style={{ color: theme.color.error, marginTop: 14 }}>{`Your plan has room for ${check.room} more products.`}</Text> : null}
            <View style={{ height: 16 }} />
            {tooMany
              ? <PrimaryButton testID="bulk-upgrade" title={PLAN_TITLE} onPress={() => router.push('/plans-billing')} />
              : <PrimaryButton testID="bulk-add" title={check.ready === 1 ? 'Add 1 product' : `Add ${check.ready} products`} disabled={!check.ready} loading={busy} onPress={() => send(file.csv, false)} />}
          </View>
        ) : null}
        <Text style={[ui.sub, { marginTop: 10 }]}>This adds new products. It doesn&apos;t change ones you already have.</Text>
      </ScrollView>
    </Screen>
  );
}
