import type { Catalog } from '../../types';

/** What the app says about the screen it shows, whichever screen that is (App.tsx). */
export default {
  'opening.named': 'Opening {name}…',
  'opening.finding': 'Finding {name}…',
  'opening.unnamed': 'Opening a project…',
  // Asked before a link opens outside the app, wherever the link is (lib/open-external.ts).
  'outside.email.title': 'Write an email?',
  'outside.email.body': 'A new email to this address opens in your email app.',
  'outside.email.open': 'Open email app',
  'outside.phone.title': 'Open this number in your phone app?',
  'outside.phone.body': 'Your phone app opens, ready to call this number.',
  'outside.phone.open': 'Open phone app',
  'outside.web.title': 'Open this link in your browser?',
  'outside.web.body': 'It opens in your web browser, outside SiteOrigin Studio.',
  'outside.web.open': 'Open in browser',
  'outside.cancel': 'Cancel',
  'outside.close': 'Close'
} as const satisfies Catalog;
