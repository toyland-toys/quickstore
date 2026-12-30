import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { theme, themed, useThemeMode } from '@/src/theme';
import { adminApi } from '@/src/api/admin';
import { PagedList, Screen, SearchBar, ui, usePagedList, when } from '@/src/components/ui';
import { English, Text } from '@/src/i18n';
import { money } from '@/src/session';
import { download } from '@/src/utils/download';

const monthName = (m: string) => new Date(`${m}-01T00:00`).toLocaleDateString([], { month: 'short', year: 'numeric' });

export default function AdminRevenue() {
  useThemeMode();
  const [q, setQ] = useState('');
  const list = usePagedList(`/admin/revenue?q=${encodeURIComponent(q.trim())}`, adminApi);
  const data = list.extra;
  // Bars compare months within one currency: rupees and dollars can't share a scale.
  const peak: Record<string, number> = {};
  data?.months.forEach((m: any) => Object.entries(m.amounts).forEach(([c, n]) => { peak[c] = Math.max(peak[c] || 0, n as number); }));

  return (
    <English>
      <Screen title="Revenue" right={<Pressable testID="admin-revenue-download" hitSlop={8} onPress={() => download(() => adminApi('/admin/exports', { method: 'POST', body: { kind: 'revenue' } }))}><Text style={ui.link}>Excel</Text></Pressable>}>
        <PagedList
          list={list} noun="payment" empty={q ? 'No payments match.' : 'No payments received yet.'}
          header={data ? (
            <View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {data.totals.map((x: any) => (
                  <View key={x.currency} style={[ui.card, { flexGrow: 1, marginBottom: 0 }]}>
                    <Text style={ui.sub}>{`Received in ${x.currency}`}</Text>
                    <Text testID={`revenue-${x.currency}`} style={styles.big}>{money(x.amount, x.currency)}</Text>
                    <Text style={ui.sub}>{`${x.payments} payment${x.payments === 1 ? '' : 's'}`}</Text>
                  </View>
                ))}
              </View>
              <Text style={[ui.sub, { marginTop: 10 }]}>UPI payments you approved and card payments from Stripe. Refunds aren&apos;t subtracted, and plans you granted for free aren&apos;t counted.</Text>
              {data.months.length ? <Text style={ui.section}>By month</Text> : null}
              {data.months.map((m: any) => (
                <View key={m.month} style={{ marginBottom: 12 }}>
                  {Object.entries(m.amounts as Record<string, number>).map(([c, n], i) => (
                    <View key={c}>
                      <View style={ui.row}><Text>{i === 0 ? monthName(m.month) : ''}</Text><Text style={{ fontWeight: '600' }}>{money(n, c)}</Text></View>
                      <View style={styles.track}><View style={[styles.fill, { width: `${(n / peak[c]) * 100}%` }]} /></View>
                    </View>
                  ))}
                </View>
              ))}
              <Text style={ui.section}>Payments</Text>
              <View style={{ flexDirection: 'row', marginBottom: 12 }}><SearchBar testID="admin-revenue-search" value={q} onChange={setQ} placeholder="Seller, plan, method or reference" /></View>
            </View>
          ) : null}
          renderItem={(p) => (
            <View style={ui.card}>
              <View style={ui.row}><Text style={[ui.cardTitle, { flex: 1 }]} numberOfLines={1}>{p.seller}</Text><Text style={ui.cardTitle}>{money(p.amount, p.currency)}</Text></View>
              <Text style={ui.sub}>{p.plan} · {p.source === 'upi' ? 'UPI' : p.source === 'paypal' ? 'PayPal' : 'Card'} · {when(p.at)}</Text>
            </View>
          )}
        />
      </Screen>
    </English>
  );
}

const styles = themed(() => ({
  big: { fontSize: 26, fontWeight: '700', marginTop: 2 },
  track: { height: 6, borderRadius: 3, backgroundColor: theme.color.surfaceTertiary, marginTop: 4 },
  fill: { height: 6, borderRadius: 3, backgroundColor: theme.color.brand },
}));
