import { Platform } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/src/api/client';

/**
 * New-order alerts on a phone. They need an EAS project ID in app.json
 * (extra.eas.projectId) and, on Android, Firebase credentials uploaded to EAS.
 * Until then, and always on the web, this does nothing and the in-app banner
 * (app/(tabs)/_layout.tsx) is how a seller hears about an order.
 */
const KEY = 'qs_push_token';

export async function registerPush() {
  if (Platform.OS === 'web') return;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) return;
  try {
    const Notifications = await import('expo-notifications');
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('orders', { name: 'Orders', importance: Notifications.AndroidImportance.HIGH });
    }
    const { granted } = await Notifications.requestPermissionsAsync();
    if (!granted) return;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api('/push-tokens', { method: 'POST', body: { token: data } });
    await AsyncStorage.setItem(KEY, data);
  } catch (e) {
    console.warn('Could not turn on order alerts', e);
  }
}

/** Before signing out, so the next person on this phone doesn't get this shop's alerts. */
export async function unregisterPush() {
  try {
    const token = await AsyncStorage.getItem(KEY);
    if (!token) return;
    await api('/push-tokens/remove', { method: 'POST', body: { token } });
    await AsyncStorage.removeItem(KEY);
  } catch {}
}
