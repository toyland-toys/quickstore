import { Linking, Platform } from 'react-native';
import { notify } from './alert';

/** Opens a download link from the API. On the web a new tab would be blocked,
 *  since the link is only known after a request; the browser stays on this
 *  page anyway because the reply is a file. */
export async function download(request: () => Promise<{ url: string }>) {
  try {
    const { url } = await request();
    if (Platform.OS === 'web') window.location.href = url;
    else await Linking.openURL(url);
  } catch (e: any) {
    notify('Could not download', e.message);
  }
}
