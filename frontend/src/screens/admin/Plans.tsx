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

const EXTRA_OPTIONS = [
  { key: 'visitor_analytics', label: 'Visitor analytics' },
  { key: 'custom_domain', label: 'Custom domain' },
  { key: 'priority_support', label: 'Priority support' },
];

type PlanForm = {
  name: string;
  product_limit: string;   // '' = unlimited
  duration_days: string;   // only meaningful for the free plan
  price_inr_month: string;
  price_usd_month: string;
  extras: string[];
  is_free: boolean;
  active: boolean;
};

const EMPTY_FORM: PlanForm = {
  name: '', product_limit: '', duration_days: '', price_inr_month: '0', price_usd_month: '0', extras: [], is_free: false, active: true,
};

/** Admin-managed subscription plan catalogue (see backend/plan_store.py).
 * Billing is UPI/Stripe-driven, not Apple/Google IAP, so what's entered
 * here is the real price/limit the app enforces and shows -- not just a
 * label next to a store price. */
export default function AdminPlans() {
  useThemeMode();
  const router = useRouter();
  const [plans, setPlans] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [newKey, setNewKey] = useState('');
  const [form, setForm] = useState<PlanForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setPlans(await adminApi('/admin/plans'));
    } catch (e: any) {
      notify('Could not load plans', e.message);
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const openEdit = (key: string) => {
    const p = plans[key];
    setForm({
      name: p.name,
      product_limit: p.product_limit != null ? String(p.product_limit) : '',
      duration_days: p.duration_days != null ? String(p.duration_days) : '',
      price_inr_month: String(p.price_inr_month),
      price_usd_month: String(p.price_usd_month),
      extras: p.extras || [],
      is_free: !!p.is_free,
      active: p.active !== false,
    });
    setEditingKey(key);
  };

  const openNew = () => {
    setForm(EMPTY_FORM);
    setNewKey('');
    setEditingKey('__new__');
  };

  const toggleExtra = (key: string) => {
    setForm((f) => ({ ...f, extras: f.extras.includes(key) ? f.extras.filter((e) => e !== key) : [...f.extras, key] }));
  };

  const save = async () => {
    if (!form.name.trim()) { notify('Missing info', 'Enter a plan name'); return; }
    const key = editingKey === '__new__' ? newKey.trim().toLowerCase() : editingKey!;
    if (editingKey === '__new__' && !/^[a-z][a-z0-9_]{1,29}$/.test(key)) {
      notify('Invalid key', 'Use lowercase letters, digits, or _ , starting with a letter');
      return;
    }
    const priceInrMonth = parseInt(form.price_inr_month, 10) || 0;
    const priceUsdMonth = parseFloat(form.price_usd_month) || 0;
    const body = {
      name: form.name.trim(),
      product_limit: form.product_limit.trim() ? parseInt(form.product_limit, 10) : null,
      duration_days: form.duration_days.trim() ? parseInt(form.duration_days, 10) : null,
      price_inr_month: priceInrMonth,
      price_inr_year: priceInrMonth * 12,
      price_usd_month: priceUsdMonth,
      price_usd_year: priceUsdMonth * 12,
      extras: form.extras,
      is_free: form.is_free,
      active: form.active,
    };
    setSaving(true);
    try {
      if (editingKey === '__new__') {
        await adminApi(`/admin/plans/${key}`, { method: 'POST', body });
      } else {
        await adminApi(`/admin/plans/${key}`, { method: 'PUT', body });
      }
      setEditingKey(null);
      load();
    } catch (e: any) {
      notify('Could not save plan', e.message);
    } finally { setSaving(false); }
  };

  const toggleActive = (key: string, p: any) => {
    const action = p.active !== false ? 'deactivate' : 'reactivate';
    confirmAction(
      action === 'deactivate' ? 'Deactivate this plan?' : 'Reactivate this plan?',
      action === 'deactivate'
        ? 'It stops being offered for new signups or upgrades. Sellers already on it keep their current plan.'
        : 'It becomes available again for new signups and upgrades.',
      { text: action === 'deactivate' ? 'Deactivate' : 'Reactivate', style: action === 'deactivate' ? 'destructive' : 'default', onPress: async () => {
        try {
          if (action === 'deactivate') await adminApi(`/admin/plans/${key}`, { method: 'DELETE' });
          else await adminApi(`/admin/plans/${key}/reactivate`, { method: 'POST' });
          load();
        } catch (e: any) {
          notify('Could not update plan', e.message);
        }
      } },
    );
  };

  const keys = Object.keys(plans);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="admin-plans-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Plans</Text>
        <Pressable testID="admin-plans-add" onPress={openNew}>
          <Ionicons name="add" size={26} color={theme.color.brand} />
        </Pressable>
      </View>

      {loading ? (
        <ActivityIndicator color={theme.color.brand} style={{ marginTop: 20 }} />
      ) : (
        <FlatList
          data={keys}
          keyExtractor={(k) => k}
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          renderItem={({ item: key }) => {
            const p = plans[key];
            const inactive = p.active === false;
            return (
              <Pressable testID={`admin-plan-${key}`} onPress={() => openEdit(key)} style={[styles.card, inactive && { opacity: 0.5 }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={styles.planName}>{p.name}{p.is_free ? ' (Free)' : ''}</Text>
                  {inactive ? <Text style={styles.inactiveTag}>Inactive</Text> : null}
                </View>
                <Text style={styles.planSub}>
                  {p.is_free ? `${p.duration_days ?? '—'} day trial` : `₹${p.price_inr_month}/mo · $${p.price_usd_month}/mo`}
                </Text>
                <Text style={styles.planSub}>
                  {p.product_limit ? `Up to ${p.product_limit} products` : 'Unlimited products'}
                  {p.extras?.length ? ` · ${p.extras.join(', ')}` : ''}
                </Text>
                {!p.is_free ? (
                  <Pressable testID={`admin-plan-toggle-${key}`} onPress={() => toggleActive(key, p)} style={{ marginTop: 8 }}>
                    <Text style={styles.toggleLink}>{inactive ? 'Reactivate' : 'Deactivate'}</Text>
                  </Pressable>
                ) : null}
              </Pressable>
            );
          }}
        />
      )}

      <Modal visible={!!editingKey} animationType="slide" onRequestClose={() => setEditingKey(null)}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <View style={styles.header}>
            <Pressable testID="plan-edit-close" onPress={() => setEditingKey(null)}>
              <Ionicons name="close" size={26} color={theme.color.onSurface} />
            </Pressable>
            <Text style={styles.title}>{editingKey === '__new__' ? 'New plan' : 'Edit plan'}</Text>
            <View style={{ width: 26 }} />
          </View>
          <ScrollView contentContainerStyle={{ padding: 20 }}>
            {editingKey === '__new__' ? (
              <FormField testID="plan-key-input" label="Plan key (e.g. pro)" value={newKey} onChangeText={setNewKey} autoCapitalize="none" />
            ) : null}
            <FormField testID="plan-name-input" label="Name" value={form.name} onChangeText={(v) => setForm((f) => ({ ...f, name: v }))} />
            <FormField
              testID="plan-limit-input" label="Product limit (blank = unlimited)" keyboardType="number-pad"
              value={form.product_limit} onChangeText={(v) => setForm((f) => ({ ...f, product_limit: v }))}
            />
            {form.is_free ? (
              <FormField
                testID="plan-duration-input" label="Free trial length (days)" keyboardType="number-pad"
                value={form.duration_days} onChangeText={(v) => setForm((f) => ({ ...f, duration_days: v }))}
              />
            ) : (
              <>
                <FormField
                  testID="plan-price-inr-input" label="Price (₹/month, billed annually)" keyboardType="decimal-pad"
                  value={form.price_inr_month} onChangeText={(v) => setForm((f) => ({ ...f, price_inr_month: v }))}
                />
                <FormField
                  testID="plan-price-usd-input" label="Price ($/month, billed annually -- Stripe)" keyboardType="decimal-pad"
                  value={form.price_usd_month} onChangeText={(v) => setForm((f) => ({ ...f, price_usd_month: v }))}
                />
              </>
            )}

            <Text style={styles.sectionLabel}>Extras</Text>
            {EXTRA_OPTIONS.map((opt) => (
              <Pressable key={opt.key} testID={`plan-extra-${opt.key}`} onPress={() => toggleExtra(opt.key)} style={styles.extraRow}>
                <Ionicons name={form.extras.includes(opt.key) ? 'checkbox' : 'square-outline'} size={20} color={theme.color.brand} />
                <Text style={styles.extraLabel}>{opt.label}</Text>
              </Pressable>
            ))}

            <View style={styles.switchRow}>
              <Text style={styles.sectionLabel}>Active</Text>
              <Switch value={form.active} onValueChange={(v) => setForm((f) => ({ ...f, active: v }))} disabled={form.is_free} />
            </View>

            <View style={{ height: 20 }} />
            <PrimaryButton testID="plan-save-btn" title="Save" onPress={save} loading={saving} />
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
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  planName: { fontSize: 15, fontWeight: '700' },
  planSub: { fontSize: 12, color: theme.color.onSurfaceMuted, marginTop: 4 },
  inactiveTag: { fontSize: 11, fontWeight: '700', color: theme.color.error },
  toggleLink: { color: theme.color.brand, fontWeight: '600', fontSize: 12 },
  sectionLabel: { fontSize: 13, fontWeight: '700', marginTop: 10, marginBottom: 6 },
  extraRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  extraLabel: { fontSize: 13, color: theme.color.onSurface },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 },
}));
