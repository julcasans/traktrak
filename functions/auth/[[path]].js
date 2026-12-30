// Token broker, a Cloudflare Pages Function on the app's origin. It completes and renews the OAuth
// sign-ins and stores nothing; how it works, and the environment variables, are in the
// package: https://github.com/julcasans/ownfile
import { createBroker } from 'ownfile/broker';

// `appId` must be the one of docs/storage.js. Never change either: the users' cookies are "tt_…".
export const { handle } = createBroker({ appId: 'traktrak', appName: 'TrakTrak', cookiePrefix: 'tt' });

export const onRequest = ({ request, env }) => handle(request, env);
