import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { adminApi } from '@/src/api/admin';
import { PagedList, Screen, SearchBar, ui, usePagedList, when } from '@/src/components/ui';
import { English, Text } from '@/src/i18n';
import { download } from '@/src/utils/download';
import { useThemeMode } from '@/src/theme';

/** "Chrome on Windows" is enough to tell two people on one PIN apart. */
function device(ua: string) {
  const browser = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Chrome/', 'Chrome'], ['Firefox/', 'Firefox'], ['Safari/', 'Safari']].find(([k]) => ua.includes(k))?.[1];
  const system = [['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Windows', 'Windows'], ['Mac OS', 'Mac'], ['Linux', 'Linux']].find(([k]) => ua.includes(k))?.[1];
  return [browser, system].filter(Boolean).join(' on ') || ua.split('/')[0] || 'Unknown device';
}

export default function AdminActivity() {
  useThemeMode();
  const [q, setQ] = useState('');
  const list = usePagedList(`/admin/activity?q=${encodeURIComponent(q.trim())}`, adminApi);
  return (
    <English>
      <Screen title="Activity log" right={<Pressable testID="admin-activity-download" hitSlop={8} onPress={() => download(() => adminApi('/admin/exports', { method: 'POST', body: { kind: 'activity' } }))}><Text style={ui.link}>Excel</Text></Pressable>}>
        <View style={{ flexDirection: 'row', paddingHorizontal: 16 }}><SearchBar testID="admin-activity-search" value={q} onChange={setQ} placeholder="Person, action, seller or IP address" /></View>
        <PagedList
          list={list} noun="change" empty={q ? 'Nothing matches.' : 'No changes yet. Changes made in this panel from now on appear here.'}
          renderItem={(a) => (
            <View style={ui.card}>
              <Text style={ui.cardTitle}>{a.action}</Text>
              {a.target ? <Text style={{ marginTop: 2 }}>{a.target}</Text> : null}
              {a.details ? <Text style={ui.sub}>{a.details}</Text> : null}
              {a.by ? <Text style={{ marginTop: 8, fontWeight: '600' }}>{a.by}</Text> : null}
              <Text style={[ui.sub, { marginTop: a.by ? 0 : 8 }]}>{when(a.at)} · {device(a.device)}{a.ip ? ` · ${a.ip}` : ''}</Text>
            </View>
          )}
        />
      </Screen>
    </English>
  );
}
