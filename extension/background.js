import { answer } from './messages.js';
import { createMenus, menuClicked, commandPressed } from './menus.js';

chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  answer(message, sender).then(reply, (error) => reply({ error: error.message }));
  return true; // the reply comes later
});
chrome.runtime.onInstalled.addListener(createMenus);
chrome.contextMenus.onClicked.addListener(menuClicked);
chrome.commands.onCommand.addListener(commandPressed);
