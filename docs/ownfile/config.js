import { PROVIDER_IDS } from './providers/index.js';

const need = (ok, message) => { if (!ok) throw new TypeError(`ownfile: ${message}`); };

export const cleanPath = (path) => {
  need(/^(\/[\w-]+)+$/.test(path), 'authPath must look like "/auth"');
  return path;
};

// Checks what the app gave once, so a mistake shows at start and not on the first save.
export function readConfig({
  appId, folder, file, empty, validate = (data) => data, applyChange,
  providers = PROVIDER_IDS, authPath = '/auth', language = 'en', messages = {}, driveFileMark = 'file',
} = {}) {
  need(/^[a-z][a-z0-9-]*$/.test(appId ?? ''), 'appId must be lower-case letters, digits and dashes');
  need(typeof folder === 'string' && folder.trim(), 'folder is required');
  need(/^[^/\\:*?"<>|]+$/.test(file ?? ''), 'file must be a file name, such as "data.json"');
  need(typeof empty === 'function', 'empty must be a function that returns new, empty data');
  need(typeof validate === 'function', 'validate must be a function');
  need(typeof applyChange === 'function', 'applyChange must be a function');
  need(/^\w+$/.test(driveFileMark), 'driveFileMark must be a word');
  need(Array.isArray(providers) && providers.length > 0, 'providers must list at least one provider');
  for (const id of providers) need(PROVIDER_IDS.includes(id), `unknown provider "${id}"`);
  return {
    appId, folder, file, empty, validate, applyChange, providers, authPath: cleanPath(authPath), language, messages, driveFileMark,
  };
}
