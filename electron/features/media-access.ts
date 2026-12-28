import { app, dialog, shell, systemPreferences } from 'electron';
import type { MediaType } from '../../shared/types';

const needsMacConsent = () => process.platform === 'darwin'
  && (app.isPackaged || !app.commandLine.hasSwitch('use-fake-device-for-media-stream'));

/** A saved website permission can't override a later change in System Settings. */
export function systemAllowsMedia(type: MediaType) {
  return !needsMacConsent() || systemPreferences.getMediaAccessStatus(type === 'audio' ? 'microphone' : 'camera') === 'granted';
}

/** Ask macOS only after the user has approved this device for the requesting site. */
export async function askForMediaAccess(device: 'camera' | 'microphone') {
  if (!needsMacConsent()) return true;
  const status = systemPreferences.getMediaAccessStatus(device);
  if (status === 'granted') return true;
  if (status === 'not-determined') return systemPreferences.askForMediaAccess(device);

  // macOS won't show its prompt again after a denial.
  const pane = device === 'camera' ? 'Camera' : 'Microphone';
  const { response } = await dialog.showMessageBox({
    type: 'info',
    message: `macOS has blocked ${device} access for Havril`,
    detail: `In System Settings, go to Privacy & Security → ${pane} and turn on Havril. Then quit and reopen Havril.`,
    buttons: ['Open System Settings', 'Cancel'], cancelId: 1
  });
  if (response === 0) await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${pane}`);
  return false;
}
