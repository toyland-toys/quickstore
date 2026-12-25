import { Platform } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '@/src/api/client';

/**
 * New-order alerts on a phone. They need an EAS project ID in app.json
 * (extra.eas.projectId) and, on Android, a Firebase project; the steps are in
 * GOOGLE_CLOUD_DEPLOY.md. Until then, and always on the web, this does nothing
 * and the in-app banner (app/(tabs)/_layout.tsx) is how a seller hears of an order.
 */
const KEY = 'qs_push_token';

/** True once this phone will get notifications. */
export async function registerPush(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) return false;
  try {
    const Notifications = await import('expo-notifications');
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('orders', { name: 'Orders', importance: Notifications.AndroidImportance.HIGH });
    }
    const { granted } = await Notifications.requestPermissionsAsync();
    if (!granted) return false;
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api('/push-tokens', { method: 'POST', body: { token: data } });
    await AsyncStorage.setItem(KEY, data);
    return true;
  } catch (e) {
    console.warn('Could not turn on order alerts', e);
    return false;
  }
}

/** Shows notifications while the app is open, and calls `open` with the order
 *  when one is tapped, including the tap that started the app. */
export function listenForPush(open: (orderId: string) => void, arrived: () => void): () => void {
  if (Platform.OS === 'web') return () => {};
  let stopped = false;
  const stops: (() => void)[] = [];
  import('expo-notifications').then((Notifications) => {
    if (stopped) return;
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
    const tapped = (response: any) => {
      const id = response?.notification.request.content.data?.order_id;
      if (typeof id !== 'string') return;
      Notifications.clearLastNotificationResponse(); // so it isn't opened again next time
      open(id);
    };
    const taps = Notifications.addNotificationResponseReceivedListener(tapped);
    const arrivals = Notifications.addNotificationReceivedListener(arrived);
    stops.push(() => taps.remove(), () => arrivals.remove());
    tapped(Notifications.getLastNotificationResponse());
  }).catch((e) => console.warn('Could not listen for order alerts', e));
  return () => { stopped = true; stops.forEach(stop => stop()); };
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
