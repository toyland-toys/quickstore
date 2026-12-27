import React, { useCallback, useState } from 'react';
import { View, Pressable, FlatList } from 'react-native';
import { Text } from '@/src/i18n';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { theme, themed, useThemeMode } from '@/src/theme';
import { api } from '@/src/api/client';
import { peek } from '@/src/api/cache';
import { SkeletonRows } from '@/src/components/ui';
import { notify } from '@/src/utils/alert';

function timeAgo(iso?: string) {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  const s = Math.floor((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Notes from the NowSell team (see app/admin-notifications.tsx). Opening
 * this screen marks everything currently shown as read, which is what
 * clears the badge on the home screen bell / Settings entry. */
export default function Notifications() {
  useThemeMode();
  const router = useRouter();
  const [items, setItems] = useState<any[]>(() => peek('/notifications')?.notifications || []);
  const [loading, setLoading] = useState(() => !peek('/notifications'));

  const load = useCallback(async () => {
    try {
      const res: any = await api('/notifications');
      setItems(res.notifications);
      if (res.unread_count > 0) await api('/notifications/mark-all-read', { method: 'POST' });
    } catch (e: any) {
      notify('Could not load notifications', e.message);
    } finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const dismiss = async (id: string) => {
    setItems((cur) => cur.map((n) => (n.id === id ? { ...n, dismissed: true } : n)));
    try {
      await api(`/notifications/${id}/dismiss`, { method: 'POST' });
    } catch {}
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable testID="notifications-back" onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={26} color={theme.color.onSurface} />
        </Pressable>
        <Text style={styles.title}>Notifications</Text>
        <View style={{ width: 26 }} />
      </View>

      {loading ? (
        <View style={{ padding: 16 }}><SkeletonRows count={4} /></View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(n) => n.id}
          contentContainerStyle={{ padding: 16, paddingBottom: 60 }}
          ListEmptyComponent={<Text style={styles.empty}>Nothing here yet.</Text>}
          renderItem={({ item }) => (
            <View style={[styles.card, item.priority === 'critical' && styles.criticalCard]} testID={`notification-${item.id}`}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                {item.priority === 'critical' ? (
                  <View style={styles.criticalTag}>
                    <Ionicons name="warning" size={12} color={theme.color.red.fg} />
                    <Text style={styles.criticalTagText}>Critical</Text>
                  </View>
                ) : <View />}
                <Text style={styles.time}>{timeAgo(item.created_at)}</Text>
              </View>
              <Text style={styles.text}>{item.text}</Text>
              {item.priority === 'critical' && !item.dismissed ? (
                <Pressable testID={`notification-dismiss-${item.id}`} onPress={() => dismiss(item.id)} style={{ marginTop: 8 }}>
                  <Text style={styles.dismissLink}>Dismiss from top banner</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const styles = themed(() => ({
  safe: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 12 },
  title: { fontSize: 17, fontWeight: '700' },
  empty: { textAlign: 'center', color: theme.color.onSurfaceMuted, marginTop: 40 },
  card: { backgroundColor: theme.color.surfaceSecondary, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: theme.color.border, marginBottom: 12 },
  criticalCard: { borderColor: theme.color.red.line },
  criticalTag: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  criticalTagText: { fontSize: 11, fontWeight: '700', color: theme.color.red.fg },
  time: { fontSize: 11, color: theme.color.onSurfaceMuted },
  text: { fontSize: 14, color: theme.color.onSurface, marginTop: 8 },
  dismissLink: { color: theme.color.brand, fontWeight: '600', fontSize: 12 },
}));
