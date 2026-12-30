// The user's list in their own storage: links.json in Google Drive, OneDrive or Dropbox.
// Connecting, reading, writing and repairing are the work of the package `ownfile`, which
// scripts/copy-ownfile.mjs puts in ownfile/ on npm install. Here is only what belongs to TrakTrak.
//
// Never change `appId`, `folder`, `file` or `driveFileMark`: they name what the users already have
// in their browsers and in their storage.
import { createClient } from './ownfile/index.js';
import { emptyData, validateData } from './core.js';
import { applyChange } from './changes.js';
import { tr, language } from './i18n.js';

export const OPTIONS = {
  appId: 'traktrak',
  folder: 'TrakTrak',
  file: 'links.json',
  driveFileMark: 'list',
  empty: emptyData,
  validate: validateData,
  applyChange,
  language,
  // The rest of its messages, in English and Spanish, come with the package.
  messages: {
    access_rejected: ({ name }) => tr('{name} rejected the access. Disconnect and connect again in Settings.', { name }),
    conflict: ({ n }) => tr('Could not save: the list kept changing ({n} attempts). Try again.', { n }),
  },
};

export const client = createClient(OPTIONS);

// The client while this browser is connected, or null.
export const connectedStore = () => (client.provider ? client : null);
