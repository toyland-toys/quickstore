import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { theme, useThemeMode } from '@/src/theme';
import { adminApi, useAdmin } from '@/src/api/admin';
import { setAdminToken } from '@/src/api/client';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Chips, Screen, ui, when } from '@/src/components/ui';
import { English, Text } from '@/src/i18n';
import { confirmAction, notify } from '@/src/utils/alert';

const ROLES = [{ value: 'support', label: 'Support' }, { value: 'admin', label: 'Admin' }] as const;
type Role = typeof ROLES[number]['value'];
const CAN: Record<Role, string> = {
  support: "Can see sellers with their products and orders, reset a seller's PIN, and handle domain requests. No payments, revenue or plan changes.",
  admin: "Can do everything except delete sellers, change where payments go, change SMS settings, or manage admin logins.",
};
const goodPin = (pin: string) => {
  if (/^\d{6,10}$/.test(pin)) return true;
  notify('Check the PIN', 'Use 6 to 10 digits');
  return false;
};
const pinProps = { keyboardType: 'number-pad', secureTextEntry: true, maxLength: 10 } as const;

function MyPin() {
  useThemeMode();
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!goodPin(pin)) return;
    setBusy(true);
    try {
      const r = await adminApi('/admin/my-pin', { method: 'PUT', body: { current_pin: current, pin } });
      await setAdminToken(r.token);
      notify('Updated', 'Use your new PIN next time you sign in.');
      router.back();
    } catch (e: any) { notify('Could not change your PIN', e.message); } finally { setBusy(false); }
  };
  return (
    <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
      <FormField testID="my-pin-current" label="Current PIN" value={current} onChangeText={setCurrent} {...pinProps} />
      <FormField testID="my-pin-new" label="New PIN (6-10 digits)" value={pin} onChangeText={setPin} {...pinProps} />
      <PrimaryButton testID="my-pin-save" title="Change PIN" loading={busy} onPress={save} />
    </ScrollView>
  );
}

function Logins() {
  useThemeMode();
  const [logins, setLogins] = useState<any[] | null>(null);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [role, setRole] = useState<Role>('support');
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState<{ id: string; pin: string } | null>(null);

  const load = useCallback(async () => {
    try { setLogins(await adminApi('/admin/logins')); } catch (e: any) { setLogins([]); notify('Could not load logins', e.message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const act = async (request: () => Promise<any>) => {
    setBusy(true);
    try { await request(); await load(); return true; } catch (e: any) { notify('Could not save', e.message); return false; } finally { setBusy(false); }
  };
  const add = async () => {
    if (!name.trim()) { notify('Missing info', "Enter the person's name"); return; }
    if (!goodPin(pin)) return;
    if (await act(() => adminApi('/admin/logins', { method: 'POST', body: { name, pin, role } }))) {
      notify('Login added', `${name.trim()} can now sign in with this name and the PIN you chose.`);
      setName(''); setPin('');
    }
  };
  const saveReset = async () => {
    if (!reset || !goodPin(reset.pin)) return;
    if (await act(() => adminApi(`/admin/logins/${reset.id}`, { method: 'PUT', body: { pin: reset.pin } }))) setReset(null);
  };

  return (
    <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
      <View style={ui.card}>
        <Text style={[ui.cardTitle, { marginBottom: 14 }]}>Add someone</Text>
        <FormField testID="login-name" label="Name" placeholder="Ravi" value={name} onChangeText={setName} maxLength={40} autoCorrect={false} />
        <FormField testID="login-pin" label="Their PIN (6-10 digits)" value={pin} onChangeText={setPin} {...pinProps} />
        <Chips testID="login-role" options={ROLES} value={role} onChange={setRole} />
        <Text style={[ui.sub, { marginTop: 10, marginBottom: 16 }]}>{CAN[role]}</Text>
        <PrimaryButton testID="login-add" title="Add login" loading={busy} onPress={add} />
      </View>
      <Text style={ui.section}>People who can sign in</Text>
      <View style={ui.card}><Text style={ui.cardTitle}>Owner</Text><Text style={ui.sub}>You. Signs in with the owner PIN and no name.</Text></View>
      {logins === null ? <ActivityIndicator color={theme.color.brand} /> : logins.map(l => (
        <View key={l.id} testID={`login-${l.name}`} style={ui.card}>
          <Text style={ui.cardTitle}>{l.name}</Text>
          <Text style={ui.sub}>{l.last_login_at ? `Last signed in ${when(l.last_login_at)}` : 'Has not signed in yet'}</Text>
          <View style={{ marginTop: 10 }}><Chips testID={`login-role-${l.name}`} options={ROLES} value={l.role} onChange={(r: Role) => { act(() => adminApi(`/admin/logins/${l.id}`, { method: 'PUT', body: { role: r } })); }} /></View>
          {reset?.id === l.id ? (
            <View style={{ marginTop: 14 }}>
              <FormField testID="login-new-pin" label="New PIN (6-10 digits)" value={reset!.pin} onChangeText={p => setReset({ id: l.id, pin: p })} {...pinProps} />
              <PrimaryButton testID="login-new-pin-save" title="Save new PIN" loading={busy} onPress={saveReset} />
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 20, marginTop: 14 }}>
            <Pressable testID={`login-reset-${l.name}`} hitSlop={10} onPress={() => setReset(reset?.id === l.id ? null : { id: l.id, pin: '' })}><Text style={ui.link}>{reset?.id === l.id ? 'Cancel' : 'Set new PIN'}</Text></Pressable>
            <Pressable testID={`login-remove-${l.name}`} hitSlop={10} onPress={() => confirmAction(`Remove ${l.name}?`, 'They are signed out of the admin panel straight away.', { text: 'Remove', style: 'destructive', onPress: () => { act(() => adminApi(`/admin/logins/${l.id}`, { method: 'DELETE' })); } })}>
              <Text style={[ui.link, { color: theme.color.error }]}>Remove</Text>
            </Pressable>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

export default function AdminLogins() {
  useThemeMode();
  const owner = useAdmin()?.role === 'owner';
  return <English><Screen title={owner ? 'Admin logins' : 'Change my PIN'}>{owner ? <Logins /> : <MyPin />}</Screen></English>;
}
