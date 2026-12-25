import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api } from '@/src/api/client';
import { PagedList, Screen, SearchBar, ui, usePagedList, when } from '@/src/components/ui';
import { Text } from '@/src/i18n';
import { notify } from '@/src/utils/alert';
import { theme, useThemeMode } from '@/src/theme';

export default function Reviews() {
  useThemeMode();
  const [q, setQ] = useState('');
  const list = usePagedList(`/reviews?q=${encodeURIComponent(q.trim())}`, api);
  const toggle = async (r: any) => {
    try {
      await api(`/reviews/${r.id}`, { method: 'PUT', body: { hidden: !r.hidden } });
      list.setItems(cur => cur.map(x => (x.id === r.id ? { ...x, hidden: !r.hidden } : x)));
    } catch (e: any) { notify('Could not update', e.message); }
  };
  return (
    <Screen title="Reviews">
      <View style={{ paddingHorizontal: 16, flexDirection: 'row' }}><SearchBar testID="reviews-search" value={q} onChange={setQ} placeholder="Product, buyer or words" /></View>
      <PagedList
        list={list} noun="review" empty={q ? 'No reviews match.' : 'No reviews yet. Buyers can review an order once you mark it delivered.'}
        renderItem={(r) => (
          <View style={[ui.card, r.hidden && { opacity: 0.6 }]} testID={`review-${r.id}`}>
            <View style={ui.row}><Text raw numberOfLines={1} style={[ui.cardTitle, { flex: 1 }]}>{r.product_title}</Text><Text raw accessibilityLabel={`${r.rating} / 5`} style={{ color: theme.color.amber.fg }}>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</Text></View>
            {r.text ? <Text raw style={{ marginTop: 6, lineHeight: 20 }}>{r.text}</Text> : null}
            <Text raw style={[ui.sub, { marginTop: 6 }]}>{r.buyer_name} · {when(r.created_at)}</Text>
            <Pressable hitSlop={10} style={{ marginTop: 10 }} onPress={() => toggle(r)}><Text style={ui.link}>{r.hidden ? 'Show in shop' : 'Hide from shop'}</Text></Pressable>
          </View>
        )}
      />
    </Screen>
  );
}
