import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { theme, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { peek } from '@/src/api/cache';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Chips, Screen, SkeletonRows, ui } from '@/src/components/ui';
import { Text } from '@/src/i18n';
import { currencySymbol, money } from '@/src/session';
import { confirmAction, notify } from '@/src/utils/alert';

const KINDS = [{ value: 'percent', label: 'Percentage' }, { value: 'fixed', label: 'Fixed amount' }] as const;
const EMPTY = { id: '', code: '', kind: 'percent' as 'percent' | 'fixed', value: '', min_order: '', max_uses: '', expires_on: '', active: true };

export default function Discounts() {
  useThemeMode();
  const [items, setItems] = useState<any[] | null>(() => peek('/discounts') || null);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try { setItems(await api('/discounts')); } catch (e: any) { setItems(cur => cur || []); notify('Could not load discounts', e.message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const save = async (f: typeof EMPTY) => {
    setSaving(true);
    try {
      const body = {
        code: f.code, kind: f.kind, value: Number(f.value), min_order: Number(f.min_order) || 0,
        max_uses: f.max_uses ? Number(f.max_uses) : null, expires_on: f.expires_on.trim() || null, active: f.active,
      };
      if (!(body.value > 0)) { notify('Missing info', 'Enter how much to take off'); return; }
      await api(f.id ? `/discounts/${f.id}` : '/discounts', { method: f.id ? 'PUT' : 'POST', body });
      setForm(null);
      await load();
    } catch (e: any) { notify('Save failed', e.message); } finally { setSaving(false); }
  };
  const edit = (d: any) => ({ ...EMPTY, ...d, value: String(d.value), min_order: d.min_order ? String(d.min_order) : '', max_uses: d.max_uses ? String(d.max_uses) : '', expires_on: d.expires_on || '' });
  const set = (key: keyof typeof EMPTY) => (v: any) => setForm(f => f && { ...f, [key]: v });

  return (
    <Screen title="Discount codes">
      <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
        {form ? (
          <View style={ui.card}>
            <FormField testID="discount-code" label="Code buyers type" placeholder="DIWALI10" autoCapitalize="characters" autoCorrect={false} value={form.code} onChangeText={set('code')} />
            <View style={{ marginBottom: 16 }}><Chips testID="discount-kind" options={KINDS} value={form.kind} onChange={set('kind')} /></View>
            <FormField testID="discount-value" label={form.kind === 'percent' ? 'Percent off' : `Amount off (${currencySymbol().trim()})`} keyboardType="decimal-pad" value={form.value} onChangeText={set('value')} />
            <FormField testID="discount-min" label={`Smallest order (${currencySymbol().trim()}, optional)`} keyboardType="decimal-pad" value={form.min_order} onChangeText={set('min_order')} />
            <FormField testID="discount-uses" label="How many times it can be used (optional)" keyboardType="number-pad" value={form.max_uses} onChangeText={set('max_uses')} />
            <FormField testID="discount-expires" label="Last day (YYYY-MM-DD, optional)" value={form.expires_on} onChangeText={set('expires_on')} />
            <PrimaryButton testID="discount-save" title="Save code" loading={saving} onPress={() => save(form)} />
            <PrimaryButton variant="ghost" title="Cancel" onPress={() => setForm(null)} />
          </View>
        ) : (
          <>
            <Text style={[ui.sub, { fontSize: 13, marginBottom: 14 }]}>Buyers enter a code at checkout. To show a sale price on one product, set its regular price when you edit the product.</Text>
            <PrimaryButton testID="discount-new" title="New code" onPress={() => setForm(EMPTY)} />
          </>
        )}
        <View style={{ height: 16 }} />
        {items === null ? <SkeletonRows count={2} /> : items.length === 0 && !form ? <Text style={[ui.sub, { textAlign: 'center' }]}>No codes yet.</Text> : items.map(d => (
          <View key={d.id} testID={`discount-${d.code}`} style={ui.card}>
            <View style={[ui.row, { alignItems: 'center' }]}>
              <Text raw style={ui.cardTitle}>{d.code}</Text>
              <Switch accessibilityLabel={d.code} value={d.active} onValueChange={active => save({ ...edit(d), active })} />
            </View>
            <Text style={{ marginTop: 2 }}>{d.kind === 'percent' ? `${d.value}% off` : `${money(d.value)} off`}</Text>
            {d.min_order ? <Text style={ui.sub}>{`On orders of ${money(d.min_order)} or more`}</Text> : null}
            <Text style={ui.sub}>{d.max_uses ? `Used ${d.used_count} of ${d.max_uses} times` : `Used ${d.used_count} time${d.used_count === 1 ? '' : 's'}`}</Text>
            {d.expires_on ? <Text style={ui.sub}>Last day: <Text raw>{d.expires_on}</Text></Text> : null}
            <View style={{ flexDirection: 'row', gap: 20, marginTop: 10 }}>
              <Pressable hitSlop={10} onPress={() => setForm(edit(d))}><Text style={ui.link}>Edit</Text></Pressable>
              <Pressable hitSlop={10} onPress={() => confirmAction('Delete this code?', 'Buyers can no longer use it. Past orders keep their discount.', { text: 'Delete', style: 'destructive', onPress: async () => { await api(`/discounts/${d.id}`, { method: 'DELETE' }); load(); } })}>
                <Text style={[ui.link, { color: theme.color.error }]}>Delete</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}
