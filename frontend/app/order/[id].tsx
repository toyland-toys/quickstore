import React, { useCallback, useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Clipboard from 'expo-clipboard';
import { theme, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { peek, peekItem } from '@/src/api/cache';
import { thumb } from '@/src/utils/thumb';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Screen, SkeletonRows, ui, when } from '@/src/components/ui';
import { Text, t } from '@/src/i18n';
import { money, useSession } from '@/src/session';
import { NEXT_STEP, ORDER_COLORS, PAYMENT_LABEL, optionsText } from '@/src/orderStatus';
import { confirmAction, notify } from '@/src/utils/alert';

const open = (url: string) => { Linking.openURL(url).catch(() => notify('Could not open that')); };

export default function OrderDetail() {
  useThemeMode();
  const { id } = useLocalSearchParams<{ id: string }>();
  const shop = useSession()?.shop;
  const [order, setOrder] = useState<any>(() => peek(`/orders/${id}`) || peekItem('/orders?', id) || null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setOrder(await api(`/orders/${id}`)); setError(''); } catch (e: any) { setError(e.message); }
  }, [id]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const change = async (path: string, body: any) => {
    setBusy(true);
    try {
      const r: any = await api(`/orders/${id}/${path}`, { method: 'PUT', body });
      setOrder(r.order);
      if (path === 'status') setNote('');
    } catch (e: any) {
      notify('Could not update order', e.message);
      load();
    } finally { setBusy(false); }
  };

  if (!order) {
    return (
      <Screen title="Order">
        {error ? <Text style={[ui.sub, { padding: 24, textAlign: 'center' }]}>{error}</Text> : <View style={{ padding: 20 }}><SkeletonRows count={4} /></View>}
      </Screen>
    );
  }

  const next = NEXT_STEP[order.status];
  const color = ORDER_COLORS[order.status];
  const amount = (n: number) => money(n, order.currency);
  const mobile = order.buyer_mobile.replace(/[^\d]/g, '');
  const tell = () => {
    const said: Record<string, string> = {
      Pending: 'We received your order', Accepted: 'We accepted your order', Shipped: 'Your order is on its way',
      Delivered: 'Your order was delivered', Cancelled: 'Your order was cancelled',
    };
    const last = order.status_history[order.status_history.length - 1]?.note;
    open(`https://wa.me/${mobile}?text=${encodeURIComponent([
      `${shop?.title || 'NowSell'}: ${t(said[order.status])} (#${order.order_no}).`, last, order.track_url,
    ].filter(Boolean).join('\n'))}`);
  };

  return (
    <Screen title={order.order_no ? `Order #${order.order_no}` : 'Order'}>
      <ScrollView contentContainerStyle={ui.body} keyboardShouldPersistTaps="handled">
        <View style={[ui.row, { alignItems: 'center', marginBottom: 14 }]}>
          <View style={[ui.pill, { backgroundColor: color.bg }]}><Text testID="order-status" style={[ui.pillText, { color: color.fg, fontSize: 13 }]}>{order.status}</Text></View>
          <Text raw style={ui.sub}>{when(order.created_at)}</Text>
        </View>

        {next || order.status === 'Cancelled' ? (
          <View style={ui.card}>
            {next ? <FormField testID="order-note" label="Note for the buyer (optional)" placeholder="Courier name and tracking number" value={note} onChangeText={setNote} maxLength={300} /> : null}
            {next ? <PrimaryButton testID="order-next-btn" title={next.label} loading={busy} onPress={() => change('status', { status: next.status, note })} /> : null}
            {next ? (
              <Pressable
                testID="order-cancel-btn" disabled={busy} style={[ui.btn, { marginTop: 8, backgroundColor: 'transparent' }]}
                onPress={() => confirmAction('Cancel this order?', 'The buyer will see that it was cancelled. Any stock it used goes back.', {
                  text: 'Cancel order', style: 'destructive', onPress: () => change('status', { status: 'Cancelled', note }),
                }, 'Keep order')}
              >
                <Text style={{ color: theme.color.error, fontWeight: '700' }}>Cancel order</Text>
              </Pressable>
            ) : (
              <Pressable testID="order-reopen-btn" disabled={busy} style={ui.btn} onPress={() => change('status', { status: 'Pending', note: '' })}>
                <Text style={ui.btnText}>Reopen order</Text>
              </Pressable>
            )}
          </View>
        ) : null}

        <View style={ui.card}>
          <Text style={ui.label}>Buyer</Text>
          <Text raw style={ui.cardTitle}>{order.buyer_name}</Text>
          <Text raw selectable style={{ marginTop: 2 }}>{order.buyer_mobile}</Text>
          {order.buyer_address ? <Text raw selectable style={{ marginTop: 6, lineHeight: 20 }}>{order.buyer_address}</Text> : null}
          {order.note ? <Text raw style={{ marginTop: 10, fontStyle: 'italic' }}>“{order.note}”</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
            <Pressable testID="order-call" style={[ui.btn, { flex: 1 }]} onPress={() => open(`tel:${order.buyer_mobile}`)}>
              <Ionicons name="call" size={17} color={theme.color.brand} /><Text style={ui.btnText}>Call</Text>
            </Pressable>
            <Pressable testID="order-whatsapp" style={[ui.btn, { flex: 1, backgroundColor: theme.color.whatsapp.bg }]} onPress={tell}>
              <Ionicons name="logo-whatsapp" size={17} color={theme.color.whatsapp.fg} /><Text style={[ui.btnText, { color: theme.color.whatsapp.fg }]}>Send update</Text>
            </Pressable>
          </View>
        </View>

        <View style={ui.card}>
          <Text style={ui.label}>Items</Text>
          {order.items.map((it: any, i: number) => (
            <View key={i} style={{ flexDirection: 'row', gap: 12, paddingVertical: 8 }}>
              {it.image_url ? <Image source={{ uri: thumb(it.image_url, 200) }} style={{ width: 44, height: 44, borderRadius: 8 }} contentFit="cover" /> : null}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text raw style={{ fontWeight: '600' }}>{it.title}</Text>
                {optionsText(it.options) ? <Text raw style={ui.sub}>{optionsText(it.options)}</Text> : null}
                <Text raw style={ui.sub}>{it.quantity} × {amount(it.price_at_purchase)}</Text>
              </View>
              <Text raw style={{ fontWeight: '600' }}>{amount(it.quantity * it.price_at_purchase)}</Text>
            </View>
          ))}
          <View style={{ borderTopWidth: 1, borderTopColor: theme.color.divider, marginTop: 6, paddingTop: 10, gap: 6 }}>
            {[['Subtotal', order.subtotal], ['Discount', -(order.discount || 0)], ['Delivery', order.delivery_fee || 0]].map(([label, value]) => (value ? (
              <View key={label} style={ui.row}><Text style={ui.sub}>{label}</Text><Text raw style={ui.sub}>{amount(value as number)}</Text></View>
            ) : null))}
            <View style={ui.row}><Text style={ui.cardTitle}>Total</Text><Text raw testID="order-total" style={ui.cardTitle}>{amount(order.total)}</Text></View>
          </View>
        </View>

        <View style={ui.card}>
          <Text style={ui.label}>Payment</Text>
          <Text testID="order-payment" style={ui.cardTitle}>{PAYMENT_LABEL[order.payment_status]}</Text>
          {order.payment_ref ? <Text raw selectable style={{ marginTop: 4 }}>UPI {order.payment_ref}</Text> : null}
          {order.payment_status === 'claimed' ? <Text style={ui.sub}>Check that this payment reached your account before marking it paid.</Text> : null}
          <Pressable testID="order-paid-btn" disabled={busy} style={[ui.btn, { marginTop: 12 }]} onPress={() => change('payment', { paid: order.payment_status !== 'paid' })}>
            <Text style={ui.btnText}>{order.payment_status === 'paid' ? 'Mark not paid' : 'Mark paid'}</Text>
          </Pressable>
        </View>

        {order.track_url ? (
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
            <Pressable testID="order-copy-link" style={[ui.btn, { flex: 1 }]} onPress={() => { Clipboard.setStringAsync(order.track_url); notify('Copied', 'The buyer can follow the order with this link.'); }}>
              <Text style={ui.btnText}>Copy order link</Text>
            </Pressable>
            {order.invoice_url ? (
              <Pressable testID="order-invoice" style={[ui.btn, { flex: 1 }]} onPress={() => open(order.invoice_url)}><Text style={ui.btnText}>Invoice</Text></Pressable>
            ) : null}
          </View>
        ) : null}

        {order.status_history.length ? (
          <View style={ui.card}>
            <Text style={ui.label}>History</Text>
            {order.status_history.map((h: any, i: number) => (
              <View key={i} style={{ paddingVertical: 6 }}>
                <View style={ui.row}><Text style={{ fontWeight: '600' }}>{h.status}</Text><Text raw style={ui.sub}>{when(h.at)}</Text></View>
                {h.note || h.by ? <Text raw style={ui.sub}>{[h.by, h.note].filter(Boolean).join(': ')}</Text> : null}
              </View>
            ))}
          </View>
        ) : null}
        {order.status === 'Delivered' ? (
          <Pressable testID="order-undo-btn" disabled={busy} onPress={() => change('status', { status: 'Shipped', note: '' })}>
            <Text style={[ui.link, { textAlign: 'center', padding: 12 }]}>Not delivered yet? Go back to Shipped</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
