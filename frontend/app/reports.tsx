import React, { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { peek } from '@/src/api/cache';
import { FormField } from '@/src/components/FormField';
import { PrimaryButton } from '@/src/components/PrimaryButton';
import { Chips, Screen, ui } from '@/src/components/ui';
import { Text } from '@/src/i18n';
import { money } from '@/src/session';
import { ORDER_COLORS } from '@/src/orderStatus';
import { notify } from '@/src/utils/alert';
import { download } from '@/src/utils/download';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const RANGES = [
  { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' },
  { value: '365', label: 'Last year' }, { value: 'custom', label: 'Choose dates' },
] as const;

/** Long ranges are grouped so there are never more bars than fit a phone. */
function bars(days: any[]) {
  const size = days.length <= 31 ? 1 : days.length <= 100 ? 7 : 30;
  const out: { from: string; to: string; sales: number }[] = [];
  for (let end = days.length; end > 0; end -= size) {
    const part = days.slice(Math.max(0, end - size), end);
    out.unshift({ from: part[0].date, to: part[part.length - 1].date, sales: part.reduce((s, d) => s + d.sales, 0) });
  }
  return out;
}
const short = (day: string) => new Date(`${day}T00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' });

export default function Reports() {
  useThemeMode();
  const [range, setRange] = useState<typeof RANGES[number]['value']>('30');
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(daysAgo(0));
  const [data, setData] = useState<any>(null);
  const [picked, setPicked] = useState<number | null>(null);

  const newest = React.useRef(0);
  const load = React.useCallback(async (a: string, b: string) => {
    const path = `/reports/sales?date_from=${a}&date_to=${b}&tz_offset=${-new Date().getTimezoneOffset()}`;
    const mine = ++newest.current;
    setData(peek(path) || null); setPicked(null);
    try {
      const r = await api(path);
      if (mine === newest.current) setData(r);
    } catch (e: any) { notify('Could not load the report', e.message); }
  }, []);
  React.useEffect(() => { load(daysAgo(29), daysAgo(0)); }, [load]);

  const choose = (value: typeof range) => {
    setRange(value);
    if (value === 'custom') return;
    const start = daysAgo(Number(value) - 1), end = daysAgo(0);
    setFrom(start); setTo(end); load(start, end);
  };

  const chart = data ? bars(data.days) : [];
  const peak = Math.max(1, ...chart.map(b => b.sales));
  const shown = picked === null ? null : chart[picked];

  return (
    <Screen title="Sales report">
      <ScrollView contentContainerStyle={ui.body}>
        <Chips testID="report-range" options={RANGES} value={range} onChange={choose} />
        {range === 'custom' ? (
          <View style={{ marginTop: 16 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><FormField testID="report-from" label="From (YYYY-MM-DD)" value={from} onChangeText={setFrom} /></View>
              <View style={{ flex: 1 }}><FormField testID="report-to" label="To (YYYY-MM-DD)" value={to} onChangeText={setTo} /></View>
            </View>
            <PrimaryButton testID="report-apply" title="Show report" onPress={() => load(from, to)} />
          </View>
        ) : null}

        {!data ? <ActivityIndicator color={theme.color.brand} style={{ marginTop: 40 }} /> : (
          <>
            <View style={{ marginTop: 20 }}>
              <Text style={ui.label}>Sales</Text>
              <Text raw testID="report-sales" style={styles.big}>{money(data.sales)}</Text>
              <Text style={ui.sub}>Accepted, shipped and delivered orders</Text>
            </View>

            <View style={styles.chart}>
              {chart.map((b, i) => (
                <Pressable
                  key={b.from} style={styles.slot} onPress={() => setPicked(picked === i ? null : i)}
                  accessibilityLabel={`${short(b.from)}: ${money(b.sales)}`}
                >
                  <View style={[styles.bar, { height: `${Math.max(1.5, (b.sales / peak) * 100)}%` }, picked !== null && picked !== i && { opacity: 0.35 }]} />
                </Pressable>
              ))}
            </View>
            <View style={ui.row}>
              {shown ? (
                <Text raw style={{ fontWeight: '700' }}>{shown.from === shown.to ? short(shown.from) : `${short(shown.from)} – ${short(shown.to)}`}: {money(shown.sales)}</Text>
              ) : <><Text raw style={ui.sub}>{short(data.days[0].date)}</Text><Text raw style={ui.sub}>{short(data.days[data.days.length - 1].date)}</Text></>}
            </View>

            <View style={styles.grid}>
              {([['Orders', data.orders], ['Average order', money(data.average_order)], ['Buyers', data.buyers], ['Shop views', data.views], ['Paid', money(data.paid)], ['Not paid yet', money(data.unpaid)]] as const).map(([label, value]) => (
                <View key={label} style={styles.stat}><Text style={ui.sub}>{label}</Text><Text raw style={styles.value}>{value}</Text></View>
              ))}
            </View>

            <Text style={ui.section}>Best sellers</Text>
            {data.top_products.length ? data.top_products.map((p: any) => (
              <View key={p.title} style={{ marginBottom: 14 }}>
                <View style={ui.row}><Text raw numberOfLines={1} style={{ flex: 1, fontWeight: '600' }}>{p.title}</Text><Text raw style={{ fontWeight: '600' }}>{money(p.sales)}</Text></View>
                <Text style={ui.sub}>{`${p.quantity} sold`}</Text>
                <View style={styles.track}><View style={[styles.fill, { width: `${(p.sales / (data.top_products[0].sales || 1)) * 100}%` }]} /></View>
              </View>
            )) : <Text style={ui.sub}>No sales in these dates.</Text>}

            <Text style={ui.section}>All orders by status</Text>
            {Object.entries(data.by_status as Record<string, number>).map(([status, n]) => (
              <View key={status} style={[ui.row, { paddingVertical: 6 }]}>
                <View style={[ui.pill, { backgroundColor: ORDER_COLORS[status].bg }]}><Text style={[ui.pillText, { color: ORDER_COLORS[status].fg }]}>{status}</Text></View>
                <Text raw style={{ fontWeight: '600' }}>{n}</Text>
              </View>
            ))}

            <View style={{ height: 20 }} />
            <PrimaryButton testID="report-download" variant="secondary" title="Download orders for Excel" onPress={() => download(() => api('/exports', { method: 'POST', body: { kind: 'orders', date_from: from, date_to: to } }))} />
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = themed(() => ({
  big: { fontSize: 36, fontWeight: '700' },
  chart: { height: 160, flexDirection: 'row', alignItems: 'flex-end', gap: 2, marginTop: 16, marginBottom: 6, borderBottomWidth: 1, borderBottomColor: theme.color.border },
  slot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  bar: { backgroundColor: theme.color.brand, borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 20 },
  stat: { flexGrow: 1, flexBasis: '45%', backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border },
  value: { fontSize: 20, fontWeight: '700', marginTop: 4 },
  track: { height: 6, borderRadius: 3, backgroundColor: theme.color.surfaceTertiary, marginTop: 6 },
  fill: { height: 6, borderRadius: 3, backgroundColor: theme.color.brand },
}));
