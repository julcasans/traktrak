// What the hosted page may ask (user-storage-spec.md §7), and only the hosted page:
//   { type: "batch", batch }          → { items, scope }
//   { type: "close", batch, listed }  → { closed }   after the page saved the batch
//   { type: "keep", batch }           → { ok }       the user keeps the tabs open
// The extension holds no credentials: the page does the writing.
import { getBatch, dropBatch } from './batches.js';
import { closeSaved } from './tabs.js';
import { isAppOrigin } from './app.js';

export async function answer(message, sender) {
  if (!(await isAppOrigin(sender?.origin))) return { error: 'This page may not ask for tabs.' };
  const batch = await getBatch(message?.batch);
  if (!batch) return { error: 'gone' };
  switch (message.type) {
    case 'batch':
      return { items: batch.items, scope: batch.scope };
    case 'close': {
      const listed = Array.isArray(message.listed) ? message.listed : [];
      // closeSaved only closes tabs of this batch that still show the page that was saved.
      const closed = await closeSaved(batch.items, listed);
      await dropBatch(message.batch);
      return { closed };
    }
    case 'keep':
      await dropBatch(message.batch);
      return { ok: true };
    default:
      return { error: `Unknown request: ${message.type}` };
  }
}
