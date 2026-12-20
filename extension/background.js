import { answer } from './messages.js';
import { createMenus, menuClicked, commandPressed } from './menus.js';
import { onLanguageChange } from './language.js';

chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  answer(message, sender).then(reply, (error) => reply({ error: error.message }));
  return true; // the reply comes later
});
chrome.runtime.onInstalled.addListener(createMenus);
chrome.runtime.onStartup.addListener(createMenus); // in the browser's language, if it changed
onLanguageChange(createMenus); // chosen in the popup
chrome.contextMenus.onClicked.addListener(menuClicked);
chrome.commands.onCommand.addListener(commandPressed);
