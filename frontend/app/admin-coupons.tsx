import React, { useCallback, useState } from 'react';
import { View, Pressable, FlatList, ActivityIndicator, Modal, ScrollView, Switch } from 'react-native';
import { AppText as Text } from '@/src/components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { notify, confirmAction } from '@/src/utils/alert';

const DISCOUNT_TYPES = [
  { key: 'percent', label: '% off' },
  { key: 'fixed_inr', label: '₹ off' },
  { key: 'fixed_usd', label: '$ off' },
];

type CouponForm = {
  discount_type: string;
  discount_value: string;
  applicable_plans: string[];  // empty = all paid plans
  max_redemptions: string;     // '' = unlimited
  expires_at: string;          // '' = never, else YYYY-MM-DD
  active: boolean;
};

const EMPTY_FORM: CouponForm = {
  discount_type: 'percent', discount_value: '', applicable_plans: [], max_redemptions: '', expires_at: '', active: true,
};

/** Admin-managed discount codes for the UPI/Stripe billing paths (see
 * backend server.py's /admin/coupons routes and _validate_coupon /
 * _apply_coupon_discount). Not usable for Apple/Google IAP or for admin's
 * own manual plan grants -- the admin can already set any plan/duration
 * directly there. */
export default function AdminCoupons() {
  useThemeMode();
  const router = useRouter();
  const [planKeys, setPlanKeys] = useState<string[]>([]);
  const [coupons, setCoupons] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [newCode, setNewCode] = useState('');
  const [form, setForm] = useState<CouponForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCoupons(await adminApi('/admin/coupons'));
    } catch (e: any) {
      notify('Could not load coupons', e.message);
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  useFocusEffect(useCallback(() => {
    adminApi('/admin/plans').then((plans: any) => setPlanKeys(Object.keys(plans).filter(key => !plans[key].is_free))).catch(() => {});
  }, []));

  const openEdit = (c: any) => {
    setForm({
      discount_type: c.discount_type,
      discount_value: String(c.discount_value),
      applicable_plans: c.applicable_plans || [],
      max_redemptions: c.max_redemptions != null ? String(c.max_redemptions) : '',
      expires_at: c.expires_at ? c.expires_at.slice(0, 10) : '',
      active: c.active !== false,
    });
    setEditingCode(c.code);
  };

  const openNew = () => {
    setForm(EMPTY_FORM);
    setNewCode('');
    setEditingCode('__new__');
  };

  const togglePlan = (key: string) => {
    setForm((f) => ({
      ...f,
      applicable_plans: f.applicable_plans.includes(key) ? f.applicable_plans.filter((p) => p !== key) : [...f.applicable_plans, key],
    }));
  };

  const save = async () => {
    const value = parseFloat(form.discount_value);
    if (isNaN(value) || value <= 0) { notify('Missing info', 'Enter a positive discount value'); return; }
    const code = editingCode === '__new__' ? newCode.trim().toUpperCase() : editingCode!;
    if (editingCode === '__new__' && !/^[A-Z0-9_-]{3,30}$/.test(code)) {
      notify('Invalid code', 'Use 3-30 chars: letters, digits, _ or -');
      return;
    }
    const body = {
      discount_type: form.discount_type,
      discount_value: value,
      applicable_plans: form.applicable_plans,
      max_redemptions: form.max_redemptions.trim() ? parseInt(form.max_redemptions, 10) : null,
      expires_at: form.expires_at.trim() ? new Date(`${form.expires_at}T23:59:59Z`).toISOString() : null,
      active: form.active,
    };
    setSaving(true);
    try {
      if (editingCode === '__new__') await adminApi(`/admin/coupons/${code}`, { method: 'POST', body });
      else await adminApi(`/admin/coupons/${code}`, { method: 'PUT', body });
      setEditingCode(null);
      load();
    } catch (e: any) {
      notify('Could not save coupon', e.message);
    } finally { setSaving(false); }
  };

  const remove = (c: any) => {
    confirmAction(
      'Delete this coupon?',
      c.redeemed_count > 0
        ? 'This coupon has already been redeemed, so it can only be deactivated, not deleted.'
        : `Permanently delete ${c.code}?`,
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try {
          await adminApi(`/admin/coupons/${c.code}`, { method: 'DELETE' });
          load();
        } catch (e: any) {
          notify('Could not delete coupon', e.message);
        }
      } },
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="admin-coupons-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Coupons</Text>
        <Pressable testID="admin-coupons-add" onPress={openNew}>
          <Ionicons name="add" size={26} color={theme.color.brand} />
        </Pressable>
      </View>

      {loading ? (
        <ActivityIndicator color={theme.color.brand} style={{ marginTop: 20 }} />
      ) : (
        <FlatList
          data={coupons}
          keyExtractor={(c) => c.code}
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          ListEmptyComponent={<Text style={styles.empty}>No coupons yet.</Text>}
          renderItem={({ item: c }) => (
            <View style={[styles.card, c.active === false && { opacity: 0.5 }]} testID={`coupon-${c.code}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={styles.code}>{c.code}</Text>
                <Text style={styles.discount}>
                  {c.discount_type === 'percent' ? `${c.discount_value}% off` : c.discount_type === 'fixed_inr' ? `₹${c.discount_value} off` : `$${c.discount_value} off`}
                </Text>
              </View>
              <Text style={styles.sub}>
                {c.applicable_plans?.length ? `Plans: ${c.applicable_plans.join(', ')}` : 'All paid plans'}
              </Text>
              <Text style={styles.sub}>
                Redeemed {c.redeemed_count}{c.max_redemptions != null ? ` / ${c.max_redemptions}` : ''}
                {c.expires_at ? ` · Expires ${c.expires_at.slice(0, 10)}` : ''}
                {c.active === false ? ' · Inactive' : ''}
              </Text>
              <View style={{ flexDirection: 'row', gap: 16, marginTop: 8 }}>
                <Pressable testID={`coupon-edit-${c.code}`} onPress={() => openEdit(c)}>
                  <Text style={styles.link}>Edit</Text>
                </Pressable>
                <Pressable testID={`coupon-delete-${c.code}`} onPress={() => remove(c)}>
                  <Text style={[styles.link, { color: theme.color.error }]}>Delete</Text>
                </Pressable>
              </View>
            </View>
          )}
        />
      )}

      <Modal visible={!!editingCode} animationType="slide" onRequestClose={() => setEditingCode(null)}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <View style={styles.header}>
            <Pressable testID="coupon-edit-close" onPress={() => setEditingCode(null)}>
              <Ionicons name="close" size={26} color={theme.color.onSurface} />
            </Pressable>
            <Text style={styles.title}>{editingCode === '__new__' ? 'New coupon' : 'Edit coupon'}</Text>
            <View style={{ width: 26 }} />
          </View>
          <ScrollView contentContainerStyle={{ padding: 20 }}>
            {editingCode === '__new__' ? (
              <FormField testID="coupon-code-input" label="Code" value={newCode} onChangeText={setNewCode} autoCapitalize="characters" />
            ) : null}

            <Text style={styles.sectionLabel}>Discount type</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
              {DISCOUNT_TYPES.map((t) => (
                <Pressable
                  key={t.key} testID={`coupon-type-${t.key}`}
                  onPress={() => setForm((f) => ({ ...f, discount_type: t.key }))}
                  style={[styles.chip, form.discount_type === t.key && styles.chipActive]}
                >
                  <Text style={[styles.chipText, form.discount_type === t.key && styles.chipTextActive]}>{t.label}</Text>
                </Pressable>
              ))}
            </View>

            <FormField
              testID="coupon-value-input" label="Discount value" keyboardType="decimal-pad"
              value={form.discount_value} onChangeText={(v) => setForm((f) => ({ ...f, discount_value: v }))}
            />

            <Text style={styles.sectionLabel}>Applicable plans (none selected = all paid plans)</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {planKeys.map((p) => (
                <Pressable
                  key={p} testID={`coupon-plan-${p}`} onPress={() => togglePlan(p)}
                  style={[styles.chip, form.applicable_plans.includes(p) && styles.chipActive]}
                >
                  <Text style={[styles.chipText, form.applicable_plans.includes(p) && styles.chipTextActive]}>{p}</Text>
                </Pressable>
              ))}
            </View>

            <FormField
              testID="coupon-max-redemptions-input" label="Max redemptions (blank = unlimited)" keyboardType="number-pad"
              value={form.max_redemptions} onChangeText={(v) => setForm((f) => ({ ...f, max_redemptions: v }))}
            />
            <FormField
              testID="coupon-expires-input" label="Expires on (YYYY-MM-DD, blank = never)"
              value={form.expires_at} onChangeText={(v) => setForm((f) => ({ ...f, expires_at: v }))}
            />

            <View style={styles.switchRow}>
              <Text style={styles.sectionLabel}>Active</Text>
              <Switch value={form.active} onValueChange={(v) => setForm((f) => ({ ...f, active: v }))} />
            </View>

            <View style={{ height: 20 }} />
            <PrimaryButton testID="coupon-save-btn" title="Save" onPress={save} loading={saving} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  empty: { textAlign: 'center', color: theme.color.onSurfaceMuted, marginTop: 40 },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  code: { fontSize: 15, fontWeight: '700' },
  discount: { fontSize: 14, fontWeight: '700', color: theme.color.brand },
  sub: { fontSize: 12, color: theme.color.onSurfaceMuted, marginTop: 4 },
  link: { color: theme.color.brand, fontWeight: '600', fontSize: 13 },
  sectionLabel: { fontSize: 13, fontWeight: '700', marginTop: 10, marginBottom: 6 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.color.surfaceSecondary, borderWidth: 1, borderColor: theme.color.border },
  chipActive: { backgroundColor: theme.color.brand, borderColor: theme.color.brand },
  chipText: { fontSize: 12, fontWeight: '600', color: theme.color.onSurface },
  chipTextActive: { color: theme.color.onBrand },
}));
