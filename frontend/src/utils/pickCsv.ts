import { Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { notify } from './alert';

/** Lets the person choose a CSV file and returns its text, or null if they didn't. */
export async function pickCsv(): Promise<{ name: string; csv: string } | null> {
  const r = await DocumentPicker.getDocumentAsync({
    type: Platform.OS === 'ios' ? ['public.comma-separated-values-text', 'public.plain-text'] : ['text/csv', 'text/comma-separated-values', 'text/plain', 'application/vnd.ms-excel'],
  });
  if (r.canceled) return null;
  const asset = r.assets[0];
  if (!/\.(csv|txt)$/i.test(asset.name)) {
    notify('That is not a CSV file', 'In Excel or Google Sheets, save or download the sheet as CSV, then choose that file.');
    return null;
  }
  return { name: asset.name, csv: asset.file ? await asset.file.text() : await (await fetch(asset.uri)).text() };
}
