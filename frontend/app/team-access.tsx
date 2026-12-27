import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { theme, useThemeMode } from '@/src/theme';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Chips, Screen, ui, when } from '@/src/components/ui';
import { api, setToken } from '@/src/api/client';
import { appOrigin } from '@/src/config';
import { Text } from '@/src/i18n';
import { registerPush } from '@/src/push';
import { confirmAction, notify } from '@/src/utils/alert';

const ROLES = [{ value: 'staff', label: 'Staff' }, { value: 'manager', label: 'Manager' }] as const;
type Role = typeof ROLES[number]['value'];
const CAN: Record<Role, string> = {
  staff: 'Can see and update orders, and change stock. Nothing else.',
  manager: 'Can run the shop: orders, products, discounts, reports and shop settings. Can\'t change your UPI ID, plan, team or domain, or delete the account.',
};

export default function TeamAccess() {
  useThemeMode();
  const [members, setMembers] = useState<any[] | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('staff');
  const [link, setLink] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [generating, setGenerating] = useState(false);

  const load = useCallback(async () => {
    try { setMembers(await api('/team')); } catch (e: any) { setMembers([]); notify('Could not load your team', e.message); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  useEffect(() => {
    if (!link) return;
    const timer = setInterval(() => setSecondsLeft(s => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, [link]);
  // The link stops working, or someone has just used it.
  useEffect(() => { if (link && secondsLeft === 0) { setLink(null); load(); } }, [link, secondsLeft, load]);

  const generate = async () => {
    if (!name.trim()) { notify('Missing info', 'Enter the person\'s name'); return; }
    setGenerating(true);
    try {
      const r: any = await api('/team/invite', { method: 'POST', body: { name: name.trim(), role } });
      setSecondsLeft(r.expires_in_seconds);
      setLink(`${appOrigin()}/team-join?token=${encodeURIComponent(r.token)}`);
    } catch (e: any) { notify('Could not create invite', e.message); } finally { setGenerating(false); }
  };

  const act = async (request: () => Promise<any>) => {
    try { await request(); } catch (e: any) { notify('Could not update', e.message); }
    load();
  };
  const remove = (m: any) => confirmAction(`Remove ${m.name}?`, 'They are signed out straight away.', {
    text: 'Remove', style: 'destructive', onPress: () => act(() => api(`/team/${m.id}`, { method: 'DELETE' })),
  });
  const signOutOthers = () => confirmAction('Sign out everyone else?', 'Every other phone and browser is signed out, and your whole team is removed. You stay signed in here.', {
    text: 'Sign out everyone', style: 'destructive',
    onPress: () => act(async () => {
      const r: any = await api('/team/sign-out-others', { method: 'POST' });
      await setToken(r.token, true);
      registerPush();
      notify('Done', 'Only this device is signed in now.');
    }),
  });

  return (
    <Screen title="Team">
      <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
        {link ? (
          <View style={ui.card}>
            <Text style={ui.cardTitle}>Send this link</Text>
            <Text style={ui.sub}>It signs one person in, once. Send it only to them.</Text>
            <Text raw selectable numberOfLines={3} style={{ fontSize: 12, marginVertical: 12 }}>{link}</Text>
            <Text style={{ color: theme.color.error, fontWeight: '700', fontSize: 12, marginBottom: 12 }}>{`Expires in ${secondsLeft} seconds`}</Text>
            <View style={{ gap: 8 }}>
              <Pressable testID="team-copy-btn" style={ui.btn} onPress={() => { Clipboard.setStringAsync(link); notify('Copied', 'Invite link copied to clipboard.'); }}><Ionicons name="copy-outline" size={18} color={theme.color.brand} /><Text style={ui.btnText}>Copy link</Text></Pressable>
              <Pressable testID="team-whatsapp-btn" style={ui.btn} onPress={() => Linking.openURL(`https://wa.me/?text=${encodeURIComponent(link)}`).catch(() => {})}><Ionicons name="logo-whatsapp" size={18} color={theme.color.whatsapp.fg} /><Text style={ui.btnText}>Share via WhatsApp</Text></Pressable>
              <Pressable testID="team-email-btn" style={ui.btn} onPress={() => Linking.openURL(`mailto:?subject=${encodeURIComponent('NowSell account access')}&body=${encodeURIComponent(link)}`).catch(() => {})}><Ionicons name="mail-outline" size={18} color={theme.color.brand} /><Text style={ui.btnText}>Share via email</Text></Pressable>
              <PrimaryButton variant="ghost" title="Done" onPress={() => { setLink(null); setName(''); load(); }} />
            </View>
          </View>
        ) : (
          <View style={ui.card}>
            <Text style={[ui.cardTitle, { marginBottom: 14 }]}>Add someone</Text>
            <FormField testID="team-name" label="Name" placeholder="Ravi" value={name} onChangeText={setName} maxLength={60} />
            <Chips testID="team-role" options={ROLES} value={role} onChange={setRole} />
            <Text style={[ui.sub, { marginTop: 10, marginBottom: 16 }]}>{CAN[role]}</Text>
            <PrimaryButton testID="generate-invite-btn" title="Create invite link" onPress={generate} loading={generating} />
          </View>
        )}

        <Text style={ui.section}>People with access</Text>
        {members === null ? <ActivityIndicator color={theme.color.brand} /> : members.length === 0 ? <Text style={ui.sub}>Only you.</Text> : members.map(m => (
          <View key={m.id} testID={`member-${m.name}`} style={ui.card}>
            <Text raw style={ui.cardTitle}>{m.name}</Text>
            <Text style={ui.sub}>Last active: <Text raw>{when(m.last_seen_at).split(',').slice(0, 1).join('')}</Text></Text>
            <View style={{ marginTop: 10 }}><Chips testID={`role-${m.name}`} options={ROLES} value={m.role} onChange={(r: Role) => act(() => api(`/team/${m.id}`, { method: 'PUT', body: { role: r } }))} /></View>
            <Pressable testID={`remove-${m.name}`} hitSlop={10} style={{ marginTop: 14 }} onPress={() => remove(m)}><Text style={[ui.link, { color: theme.color.error }]}>Remove access</Text></Pressable>
          </View>
        ))}

        <Text style={ui.section}>Lost a phone, or shared a link earlier?</Text>
        <Text style={[ui.sub, { marginBottom: 12 }]}>People you invited before this list existed aren&apos;t shown above. Signing everyone out ends their access too.</Text>
        <PrimaryButton testID="sign-out-others" variant="secondary" title="Sign out everyone else" onPress={signOutOthers} />
      </ScrollView>
    </Screen>
  );
}
