// Where the hosted page is (user-storage-spec.md §7). An unpacked copy (installType
// "development") talks to the local dev server, scripts/dev.mjs; the store copy never does, and
// scripts/pack-extension.sh also takes the local address out of its manifest.
export const APP_ORIGIN = 'https://app.traktrak.link';
export const DEV_ORIGIN = 'http://localhost:8788';

async function isDevelopment() {
  try {
    return (await chrome.management.getSelf()).installType === 'development';
  } catch {
    return false;
  }
}

export const appOrigin = async () => ((await isDevelopment()) ? DEV_ORIGIN : APP_ORIGIN);

export async function isAppOrigin(origin) {
  if (origin === APP_ORIGIN) return true;
  return origin === DEV_ORIGIN && isDevelopment();
}
