import { answer } from './messages.js';

chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  answer(message, sender).then(reply, (error) => reply({ error: error.message }));
  return true; // the reply comes later
});
