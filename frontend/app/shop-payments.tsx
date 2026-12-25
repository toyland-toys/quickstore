import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { theme, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Screen, ui } from '@/src/components/ui';
import { Text } from '@/src/i18n';
import { currencySymbol, useRole } from '@/src/session';
import { notify } from '@/src/utils/alert';

const NUMBERS = ['delivery_fee', 'free_delivery_above', 'default_gst_rate'] as const;
const TEXTS = ['upi_id', 'upi_name', 'gstin', 'legal_name', 'invoice_prefix'] as const;
type Field = typeof NUMBERS[number] | typeof TEXTS[number];

export default function ShopPayments() {
  useThemeMode();
  const role = useRole();
  const [form, setForm] = useState<Record<Field, string> | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const { shop }: any = await api('/me');
      setForm(Object.fromEntries([...NUMBERS, ...TEXTS].map(k => [k, shop?.[k] == null ? '' : String(shop[k])])) as Record<Field, string>);
    } catch (e: any) { notify('Could not load settings', e.message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const save = async () => {
    if (!form) return;
    const body: any = {};
    for (const key of NUMBERS) {
      const value = form[key].trim() ? Number(form[key]) : null;
      if (value !== null && !(value >= 0)) { notify('Check the amounts', 'Use numbers only, such as 50'); return; }
      body[key] = value;
    }
    for (const key of TEXTS) if (role === 'owner' || !key.startsWith('upi_')) body[key] = form[key].trim();
    setSaving(true);
    try {
      await api('/me/shop', { method: 'PUT', body });
      await load();
      notify('Saved', 'Your shop is updated.');
    } catch (e: any) { notify('Save failed', e.message); } finally { setSaving(false); }
  };

  if (!form) return <Screen title="Payments, delivery and GST"><ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} /></Screen>;
  const field = (key: Field, label: string, more: object = {}) => (
    <FormField testID={`shop-${key}`} label={label} value={form[key]} onChangeText={v => setForm({ ...form, [key]: v })} autoCorrect={false} {...more} />
  );
  const symbol = currencySymbol().trim();
  return (
    <Screen title="Payments, delivery and GST">
      <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
        <Text style={[ui.section, { marginTop: 0 }]}>Get paid by UPI</Text>
        <Text style={[ui.sub, { marginBottom: 14 }]}>Buyers see a QR code and a pay button for the exact amount after ordering. The money goes straight to you. NowSell takes no share and can&apos;t confirm it, so check your bank before marking an order paid.</Text>
        {role === 'owner' ? (
          <>
            {field('upi_id', 'Your UPI ID', { placeholder: 'yourshop@okhdfcbank', autoCapitalize: 'none' })}
            {field('upi_name', 'Name on the account', { placeholder: 'Zee Toys' })}
          </>
        ) : <Text style={ui.sub}>Only the account owner can change where payments go.</Text>}

        <Text style={ui.section}>Delivery charge</Text>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>{field('delivery_fee', `Charge per order (${symbol})`, { keyboardType: 'decimal-pad', placeholder: '0' })}</View>
          <View style={{ flex: 1 }}>{field('free_delivery_above', `Free above (${symbol})`, { keyboardType: 'decimal-pad', placeholder: 'Never' })}</View>
        </View>

        <Text style={ui.section}>Invoices and GST</Text>
        <Text style={[ui.sub, { marginBottom: 14 }]}>Every order you accept gets a numbered invoice. Add your GSTIN to make it a tax invoice. Your prices are treated as already including GST. Ask your accountant to check the first few.</Text>
        {field('gstin', 'GSTIN (optional)', { placeholder: '23ABCDE1234F1Z5', autoCapitalize: 'characters', maxLength: 15 })}
        {field('legal_name', 'Registered business name (optional)')}
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}>{field('default_gst_rate', 'Usual GST rate (%)', { keyboardType: 'decimal-pad', placeholder: '18' })}</View>
          <View style={{ flex: 1 }}>{field('invoice_prefix', 'Invoice prefix', { placeholder: 'INV', autoCapitalize: 'characters', maxLength: 5 })}</View>
        </View>
        <PrimaryButton testID="shop-payments-save" title="Save changes" loading={saving} onPress={save} />
      </ScrollView>
    </Screen>
  );
}
