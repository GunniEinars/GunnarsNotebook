/**
 * Native Windows toast for the 'nearby' presence tier — the user is active on
 * this machine but the app itself isn't the focused window, so an in-app chat
 * bubble would go unseen. Deliberately NOT used for 'away' (see
 * atlasMessenger.ts) — a toast popping onto a possibly screen-shared desktop
 * mid-meeting is a privacy risk, not just noise.
 */

let permissionChecked = false;
let permissionGranted = false;

async function ensurePermission(): Promise<boolean> {
  if (permissionChecked) return permissionGranted;
  permissionChecked = true;
  try {
    const { isPermissionGranted, requestPermission } = await import('@tauri-apps/plugin-notification');
    permissionGranted = await isPermissionGranted();
    if (!permissionGranted) {
      permissionGranted = (await requestPermission()) === 'granted';
    }
  } catch (e) {
    console.warn('[osToast] Notification permission check failed:', e);
    permissionGranted = false;
  }
  return permissionGranted;
}

export async function sendOsToast(title: string, body: string): Promise<boolean> {
  try {
    if (!(await ensurePermission())) return false;
    const { sendNotification } = await import('@tauri-apps/plugin-notification');
    sendNotification({ title, body });
    return true;
  } catch (e) {
    console.warn('[osToast] Failed to send notification:', e);
    return false;
  }
}
