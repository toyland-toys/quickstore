import { Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { theme } from '@/src/theme';

/** Opens a page over the app, with a close button that leads straight back.
 *  This is the phone's own secure browser view, not an embedded one: PayPal
 *  and card checks refuse those, and here the address stays visible. */
export async function openInApp(url: string) {
  if (Platform.OS === 'web') { window.location.assign(url); return; }
  await WebBrowser.openBrowserAsync(url, {
    toolbarColor: theme.color.surface, controlsColor: theme.color.brand, showTitle: true,
    dismissButtonStyle: 'close', presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
  });
}
