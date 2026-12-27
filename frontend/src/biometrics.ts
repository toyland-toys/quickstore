import { Platform } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { getBiometricChoice, setBiometricChoice } from '@/src/api/client';
import { t } from '@/src/i18n';
import { confirmAction, notify } from '@/src/utils/alert';

/**
 * Fingerprint or face instead of the app PIN. The phone does the matching and
 * only answers yes or no; NowSell never receives a fingerprint or a face. The
 * PIN always works too, and signing out turns this off.
 *
 * Only methods the phone itself rates as strong are used: every fingerprint
 * reader and Face ID, but not the basic face unlock a photo can fool.
 */
export type Support = 'ready' | 'not-set-up' | 'none';

export async function biometricSupport(): Promise<Support> {
  if (Platform.OS === 'web') return 'none';
  try {
    if (!(await LocalAuthentication.hasHardwareAsync())) return 'none';
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    return level === LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG ? 'ready' : 'not-set-up';
  } catch { return 'none'; }
}

async function ask(message: string): Promise<{ ok: boolean; locked: boolean }> {
  try {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage: t(message), cancelLabel: t('Use PIN'), fallbackLabel: '',
      disableDeviceFallback: true, biometricsSecurityLevel: 'strong',
    });
    return { ok: r.success, locked: !r.success && r.error === 'lockout' };
  } catch { return { ok: false, locked: false }; }
}

export const biometricsOn = async () => (await getBiometricChoice()) === 'on' && (await biometricSupport()) === 'ready';

export const unlockWithBiometrics = () => ask('Unlock NowSell');

/** Turning it on needs one good match, so it can't be switched on by someone
 *  who only picked up an unlocked phone. */
export async function setBiometrics(on: boolean): Promise<boolean> {
  if (on && !(await ask('Confirm it is you')).ok) return false;
  await setBiometricChoice(on ? 'on' : 'no');
  return true;
}

/** Offered once, after the PIN is set or first used. Settings has it later. */
export async function offerBiometrics() {
  if ((await getBiometricChoice()) || (await biometricSupport()) !== 'ready') return;
  await setBiometricChoice('no');
  confirmAction('Unlock faster?', 'Use your fingerprint or face instead of typing your PIN. You can change this in Settings.', {
    text: 'Turn on',
    onPress: async () => { if (await setBiometrics(true)) notify('Done', 'Next time, unlock with your fingerprint or face.'); },
  }, 'Not now');
}
