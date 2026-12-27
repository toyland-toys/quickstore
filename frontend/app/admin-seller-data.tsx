import React, { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { STATUS_COLORS, theme, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { Chips, PagedList, Screen, SearchBar, ui, usePagedList, when } from '@/src/components/ui';
import { English, Text } from '@/src/i18n';
import { thumb } from '@/src/utils/thumb';
import { money } from '@/src/session';
import { ORDER_COLORS, PAYMENT_LABEL, optionsText } from '@/src/orderStatus';

const VIEWS = [{ value: 'products', label: 'Products' }, { value: 'orders', label: 'Orders' }] as const;
type View_ = typeof VIEWS[number]['value'];

function Pill({ text, color }: { text: string; color?: { bg: string; fg: string } }) {
  useThemeMode();
  return <View style={[ui.pill, { backgroundColor: (color || theme.color.grey).bg, marginTop: 6 }]}><Text style={[ui.pillText, { color: (color || theme.color.grey).fg }]}>{text}</Text></View>;
}

/** Read-only: support can see what a seller has without changing it. */
export default function AdminSellerData() {
  useThemeMode();
  const params = useLocalSearchParams<{ id: string; name?: string; view?: View_ }>();
  const [view, setView] = useState<View_>(params.view || 'products');
  const [q, setQ] = useState('');
  const list = usePagedList(`/admin/sellers/${params.id}/${view}?q=${encodeURIComponent(q.trim())}`, adminApi);
  const choose = (v: View_) => { setQ(''); list.setItems([]); setView(v); };

  return (
    <English>
      <Screen title={params.name || 'Seller'}>
        <View style={{ paddingHorizontal: 16, gap: 12 }}>
          <Chips testID="seller-view" options={VIEWS} value={view} onChange={choose} />
          <View style={{ flexDirection: 'row' }}><SearchBar testID="seller-data-search" value={q} onChange={setQ} placeholder={view === 'products' ? 'Search products' : 'Buyer, mobile, order number or product'} /></View>
        </View>
        <PagedList
          list={list} noun={view === 'products' ? 'product' : 'order'} empty={q ? 'Nothing matches.' : `This seller has no ${view} yet.`}
          renderItem={(x) => (x.items ? (
            <View style={ui.card}>
              <View style={ui.row}><Text style={[ui.cardTitle, { flex: 1 }]}>{x.order_no ? `#${x.order_no} ` : ''}{x.buyer_name}</Text><Text style={ui.cardTitle}>{money(x.total, x.currency)}</Text></View>
              <Text style={ui.sub}>{when(x.created_at)} · {x.buyer_mobile}</Text>
              {x.items.map((it: any, i: number) => <Text key={i} style={{ fontSize: 13, marginTop: 4 }}>{it.quantity}× {it.title}{optionsText(it.options) ? ` (${optionsText(it.options)})` : ''}</Text>)}
              <View style={{ flexDirection: 'row', gap: 6 }}><Pill text={x.status} color={ORDER_COLORS[x.status]} /><Pill text={PAYMENT_LABEL[x.payment_status]} /></View>
            </View>
          ) : (
            <View style={[ui.card, { flexDirection: 'row', gap: 12 }]}>
              {x.image_urls?.[0] ? <Image source={{ uri: thumb(x.image_urls[0], 200) }} style={{ width: 56, height: 56, borderRadius: 10 }} contentFit="cover" /> : null}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={ui.cardTitle} numberOfLines={2}>{x.title}</Text>
                <Text style={ui.sub}>{money(x.price, list.extra?.currency)} · MOQ {x.min_quantity}{x.stock_qty == null ? '' : ` · ${x.stock_qty} in stock`}</Text>
                <Pill text={x.status} color={STATUS_COLORS[x.status]} />
              </View>
            </View>
          ))}
        />
      </Screen>
    </English>
  );
}
