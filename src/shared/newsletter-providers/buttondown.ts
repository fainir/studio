/**
 * Buttondown (#5792): a Signup form posts to the list's embed-subscribe address as a plain HTML form, as Buttondown's
 * own embed does (https://docs.buttondown.com/building-your-subscriber-base). Buttondown asks sites not to send it
 * with `fetch`: it may answer with a CAPTCHA or a correction the visitor has to see. No API key takes part.
 */
import type { PostingNewsletterProvider } from '@shared/form-contract';

/** Where Buttondown takes an embedded form's sign-ups, before the username. */
const SUBSCRIBE = 'https://buttondown.com/api/emails/embed-subscribe/';

/**
 * A username, bare or in a pasted embed-subscribe address. Only letters, digits, hyphens and underscores, so nothing
 * typed here can reach another path or carry a query of its own.
 */
const USERNAME = /^(?:https:\/\/buttondown\.com\/api\/emails\/embed-subscribe\/([\w-]+)\/?|([\w-]+))$/;

export const BUTTONDOWN: PostingNewsletterProvider = {
  id: 'buttondown',
  label: 'Buttondown',
  setup:
    'Enter your Buttondown username, or paste the address your Buttondown embed form posts to. Sign-ups go straight to your list, and no API key is needed.',
  links: [{ name: 'Buttondown', url: 'https://buttondown.com' }],
  hosts: ['buttondown.com'],
  mode: 'native-post',
  settings: [
    {
      prop: 'buttondownUsername',
      label: 'Buttondown username',
      missing: 'Add your Buttondown username.',
      invalid:
        'Use your Buttondown username (letters, digits, hyphens and underscores), or the address starting with https://buttondown.com/api/emails/embed-subscribe/.',
      read(text) {
        const found = USERNAME.exec(text);
        return found?.[1] ?? found?.[2];
      }
    }
  ],
  action: (values) => `${SUBSCRIBE}${values.buttondownUsername}`,
  fields: { email: 'email' },
  hidden: () => ({ embed: '1' }),
  confirmsDelivery: false
};
