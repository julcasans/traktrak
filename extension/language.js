// The extension's language: Chrome's own, unless the user chose one in the popup. Chrome's
// chrome.i18n cannot change language, so a chosen one is read from the same _locales files.
export const LANGUAGES = [['en', 'English'], ['es', 'Español']];
const KEY = 'language';

// '' means Chrome's language.
export async function chosenLanguage() {
  const { [KEY]: code } = await chrome.storage.local.get(KEY);
  return LANGUAGES.some(([known]) => known === code) ? code : '';
}
export const chooseLanguage = (code) => (code ? chrome.storage.local.set({ [KEY]: code }) : chrome.storage.local.remove(KEY));
export const onLanguageChange = (callback) => chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && KEY in changes) callback();
});

// Returns text(key, ...values), which gives a message of _locales in the current language.
export async function loadTexts() {
  const code = await chosenLanguage();
  if (!code) return (key, ...values) => chrome.i18n.getMessage(key, values.map(String));
  const messages = await (await fetch(chrome.runtime.getURL(`_locales/${code}/messages.json`))).json();
  return (key, ...values) => {
    const { message, placeholders = {} } = messages[key];
    // A placeholder's content is "$1", "$2"…: the position of its value.
    return message.replace(/\$(\w+)\$/g, (_, name) => String(values[placeholders[name.toLowerCase()].content.slice(1) - 1]));
  };
}
