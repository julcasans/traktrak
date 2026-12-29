import { createDriveAdapter } from './google.js';
import { createOneDriveAdapter } from './onedrive.js';
import { createDropboxAdapter } from './dropbox.js';

// `revokes` is false where the provider has no way for the app to withdraw its own access.
export const PROVIDERS = {
  google: { name: 'Google Drive', revokes: true, create: createDriveAdapter },
  onedrive: { name: 'OneDrive', revokes: false, manageUrl: 'https://account.live.com/consent/Manage', create: createOneDriveAdapter },
  dropbox: { name: 'Dropbox', revokes: true, create: createDropboxAdapter },
};
export const PROVIDER_IDS = Object.keys(PROVIDERS);

// What the page's Content-Security-Policy must allow in connect-src, beside 'self'.
// OneDrive answers a read of the file with a redirect to one of the last three.
export const CONNECT_SOURCES = {
  google: ['https://www.googleapis.com'],
  onedrive: ['https://graph.microsoft.com', 'https://*.1drv.com', 'https://*.microsoftpersonalcontent.com', 'https://*.sharepoint.com'],
  dropbox: ['https://api.dropboxapi.com', 'https://content.dropboxapi.com'],
};
