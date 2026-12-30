import React, { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { theme, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { workInShop } from '@/src/api/client';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { PagedList, Screen, SearchBar, ui, usePagedList } from '@/src/components/ui';
import { publicShopOrigin, publicShopOriginDisplay } from '@/src/config';
import { English, Text } from '@/src/i18n';
import { confirmAction, notify } from '@/src/utils/alert';

const count = (n: number) => `${n} product${n === 1 ? '' : 's'}`;

function NewShop({ onAdded }: { onAdded: () => void }) {
  useThemeMode();
  const [title, setTitle] = useState('');
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      await adminApi('/admin/shops', { method: 'POST', body: { title, handle } });
      setTitle(''); setHandle('');
      onAdded();
    } catch (e: any) { notify('Could not add the shop', e.message); } finally { setBusy(false); }
  };
  return (
    <View style={ui.card}>
      <Text style={[ui.cardTitle, { marginBottom: 14 }]}>Prepare a shop</Text>
      <FormField testID="shop-title" label="Shop name" placeholder="Sharma Toys" value={title} onChangeText={setTitle} maxLength={120} />
      <FormField testID="shop-handle" label={`Shop link: ${publicShopOriginDisplay()}/`} placeholder="sharmatoys" value={handle} onChangeText={v => setHandle(v.toLowerCase().trim())} autoCapitalize="none" autoCorrect={false} maxLength={30} />
      <PrimaryButton testID="shop-add" title="Add shop" loading={busy} disabled={!handle} onPress={add} />
      <Text style={[ui.sub, { marginTop: 10 }]}>It starts hidden. Fill it in, then make it public when it is ready to show.</Text>
    </View>
  );
}

function HandOver({ shop, onDone }: { shop: any; onDone: () => void }) {
  useThemeMode();
  const [mobile, setMobile] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (number: string, replace: boolean) => {
    setBusy(true);
    try {
      await adminApi(`/admin/shops/${shop.id}/transfer`, { method: 'POST', body: { mobile_number: number, replace_handle: replace } });
      notify('Shop handed over', `${number} now owns /${shop.handle}. They sign in to the app with this number.`);
      onDone();
    } catch (e: any) { notify('Could not hand over the shop', e.message); } finally { setBusy(false); }
  };
  const check = async () => {
    setBusy(true);
    try {
      const r = await adminApi(`/admin/shops/${shop.id}/transfer?mobile_number=${encodeURIComponent(mobile)}`);
      const a = r.account;
      const replaces = !!a?.handle && a.handle !== r.handle;
      const lines = [`/${r.handle} and its ${count(r.products)} will belong to ${r.mobile_number}. You can't take it back.`];
      if (!a) lines.push('This number has no account yet. The shop goes public now and their free trial starts today.');
      else {
        lines.push(`This seller already has an account${a.title ? ` (${a.title})` : ''} with ${count(a.products)}. Those stay, and anything they typed about their shop is kept.`);
        if (replaces) lines.push(`Their shop link changes from /${a.handle} to /${r.handle}. The old link stops working.`);
        if (!a.plan_active) lines.push('Their plan has ended, so the shop stays closed until they renew.');
        if (a.over_limit) lines.push(`Their ${a.plan_name} plan allows ${count(a.product_limit)}. They will be over it and can't add more until they upgrade.`);
      }
      confirmAction('Hand over this shop?', lines.join('\n\n'), { text: 'Hand over', style: 'destructive', onPress: () => { send(r.mobile_number, replaces); } });
    } catch (e: any) { notify('Check the number', e.message); } finally { setBusy(false); }
  };
  return (
    <View style={{ marginTop: 14 }}>
      <FormField testID="shop-mobile" label="The seller's mobile number" placeholder="+919876543210" keyboardType="phone-pad" value={mobile} onChangeText={setMobile} />
      <PrimaryButton testID="shop-handover-check" title="Continue" loading={busy} disabled={!mobile.trim()} onPress={check} />
    </View>
  );
}

function Shop({ shop, reload }: { shop: any; reload: () => void }) {
  useThemeMode();
  const router = useRouter();
  const [giving, setGiving] = useState(false);
  const act = async (request: () => Promise<any>, failed: string) => {
    try { await request(); reload(); } catch (e: any) { notify(failed, e.message); }
  };
  const edit = async () => {
    try {
      const r = await adminApi(`/admin/shops/${shop.id}/session`, { method: 'POST' });
      workInShop(r.token);
      router.push('/(tabs)');
    } catch (e: any) { notify('Could not open the shop', e.message); }
  };
  const pause = () => act(() => adminApi(`/admin/sellers/${shop.id}/pause`, { method: 'PUT', body: { paused: !shop.paused } }), 'Could not change the shop');
  const remove = () => confirmAction(`Delete /${shop.handle}?`, `This removes the shop, its ${count(shop.products)} and their photos. It cannot be undone.`, {
    text: 'Delete', style: 'destructive', onPress: () => { act(() => adminApi(`/admin/shops/${shop.id}`, { method: 'DELETE' }), 'Could not delete the shop'); },
  });
  const link = (id: string, text: string, onPress: () => void, color?: string) => (
    <Pressable testID={`shop-${id}-${shop.handle}`} hitSlop={8} onPress={onPress}><Text style={[ui.link, color ? { color } : null]}>{text}</Text></Pressable>
  );
  return (
    <View testID={`shop-${shop.handle}`} style={ui.card}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Text style={[ui.cardTitle, { flex: 1 }]}>{shop.title || shop.handle}</Text>
        <Text testID={`shop-state-${shop.handle}`} style={{ fontSize: 13, fontWeight: '700', color: shop.paused ? theme.color.onSurfaceMuted : theme.color.brand }}>{shop.paused ? 'Hidden' : 'Public'}</Text>
      </View>
      <Text style={ui.sub}>{publicShopOriginDisplay()}/{shop.handle} · {count(shop.products)}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, rowGap: 14, marginTop: 14 }}>
        {link('edit', 'Edit shop', edit)}
        {link('pause', shop.paused ? 'Make public' : 'Hide', pause)}
        {shop.paused ? null : link('view', 'View', () => { Linking.openURL(`${publicShopOrigin()}/${shop.handle}`); })}
        {link('give', giving ? 'Cancel' : 'Hand over', () => setGiving(!giving))}
        {link('delete', 'Delete', remove, theme.color.error)}
      </View>
      {giving ? <HandOver shop={shop} onDone={reload} /> : null}
    </View>
  );
}

export default function AdminShops() {
  useThemeMode();
  const [q, setQ] = useState('');
  const list = usePagedList(`/admin/shops?q=${encodeURIComponent(q.trim())}`, adminApi);
  return (
    <English>
      <Screen title="Prepared shops">
        <View style={{ flexDirection: 'row', paddingHorizontal: 16 }}><SearchBar testID="shops-search" value={q} onChange={setQ} placeholder="Shop name or link" /></View>
        <PagedList
          list={list} noun="shop" header={q ? null : <NewShop onAdded={list.reload} />}
          empty={q ? 'Nothing matches.' : 'No shops yet. Prepare one before you meet a seller, then hand it over when they join.'}
          renderItem={s => <Shop shop={s} reload={list.reload} />}
        />
      </Screen>
    </English>
  );
}
