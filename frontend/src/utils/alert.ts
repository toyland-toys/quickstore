import { Alert, Platform } from 'react-native';
import { t } from '@/src/i18n';

/**
 * React Native Web's Alert.alert is a hard no-op (see
 * node_modules/react-native-web/src/exports/Alert): calling it does nothing
 * at all on web -- no dialog, and critically, it never invokes any button's
 * onPress. Every info message and confirm dialog in this app needs to go
 * through these helpers instead of calling Alert.alert directly, or it
 * silently does nothing on the web build.
 */

export function notify(title: string, message?: string) {
  title = t(title); message = message && t(message);
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.alert(message ? `${title}\n\n${message}` : title);
    return;
  }
  Alert.alert(title, message);
}

type ConfirmButton = { text: string; onPress?: () => void; style?: 'default' | 'destructive' };

export function confirmAction(title: string, message: string, confirmButton: ConfirmButton, cancelText = 'Cancel') {
  title = t(title); message = t(message);
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) {
      confirmButton.onPress?.();
    }
    return;
  }
  Alert.alert(title, message, [{ text: t(cancelText), style: 'cancel' }, { ...confirmButton, text: t(confirmButton.text) }]);
}
