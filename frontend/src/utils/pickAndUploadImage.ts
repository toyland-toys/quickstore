import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { api, uploadImage } from '@/src/api/client';

/** Shared by every single-image picker (shop logo, storefront header image,
 * product photos) -- permission check, resize/convert to JPEG, presigned
 * upload. Returns the public URL, or null if the user cancelled or something
 * failed (the caller shows its own error via notify()). */
export async function pickAndUploadImage(): Promise<string | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error('Allow photo access to upload an image');
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.9 });
  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  const manipulated = await ImageManipulator.manipulateAsync(
    asset.uri,
    [{ resize: { width: 1280 } }],
    { compress: 0.82, format: ImageManipulator.SaveFormat.JPEG },
  );
  const name = `image-${Date.now()}.jpg`;
  const ct = 'image/jpeg';
  const presign: any = await api('/uploads/presign', { method: 'POST', body: { filename: name, content_type: ct } });
  await uploadImage(presign.upload_url, manipulated.uri, ct);
  return presign.public_url;
}
