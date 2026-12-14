/**
 * Hyvor Talk (#5799): hosted comments, shown by its `<hyvor-talk-comments>` web component
 * (https://hyvor.com/talk/docs/comments).
 *
 * Its client adds the service's ES module once for the page, which defines the element, and gives each entry's thread an
 * element of its own, keyed by the thread's `page-id`: the collection's ID and the entry's own, never its address, so a
 * renamed entry keeps its comments. A move to another entry takes the element away and adds the next one. The module
 * itself stays, since a custom element can't be undefined. The element's `colors` is the page's palette, moved in place,
 * and its `loading` the collection's choice.
 */
import type { CommentAdapter } from './comments';

const ORIGIN = 'https://talk.hyvor.com';

/** The codes `page-language` takes (https://hyvor.com/talk/docs/language). */
const LANGUAGES = [
  'en-us',
  'es',
  'pt',
  'pt-br',
  'cs',
  'nl',
  'it',
  'fr',
  'ko',
  'hu',
  'fa',
  'vi',
  'ru',
  'de',
  'de-ch',
  'sv',
  'pl',
  'el',
  'ar',
  'da',
  'id',
  'ro',
  'fi',
  'tr',
  'nb',
  'nn',
  'ca',
  'kn',
  'sk',
  'sl',
  'he',
  'zh-cn',
  'bn',
  'ka'
];

/** A Website ID, as the Console shows it: a whole number. */
const WEBSITE_ID = /^[1-9][0-9]{0,14}$/;

/** The `website-id` an embed code or a framework's component names, quoted, braced or bare. */
const PASTED_ID = /(?<![\w-])(?:website-id|websiteId)\s*=\s*(?:"\s*(\d+)\s*"|'\s*(\d+)\s*'|\{\s*(\d+)\s*\}|(\d+)(?=\s|\/?>|$))/g;

/** The Website ID out of pasted embed code that names exactly one, or the text as it was. */
function pastedWebsiteId(value: string): string {
  const code = value.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const ids = new Set([...code.matchAll(PASTED_ID)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]));
  return ids.size === 1 ? [...ids][0] : value;
}

const CLIENT = `const EMBED = '${ORIGIN}/embed/embed.js';
const TAG = 'hyvor-talk-comments';
const LANGUAGES = ${JSON.stringify(LANGUAGES)};
/** How long the script has to arrive and define the element. */
const LOAD_WAIT = 30000;

/** Hyvor Talk's code for the language of the entry's page, or none, which leaves the website's own language. */
function languageCode(language) {
	const tag = String(language || '').toLowerCase();
	const [primary] = tag.split('-');
	if (LANGUAGES.includes(tag)) return tag;
	if (primary === 'en') return 'en-us';
	if (primary === 'no') return 'nb';
	// Its one Chinese is Simplified.
	if (primary === 'zh') return /^zh-(tw|hk|mo|hant)\\b/.test(tag) ? '' : 'zh-cn';
	return LANGUAGES.includes(primary) ? primary : '';
}

/** The script on its way, and how many were added: each thread waits for the same one. */
let loading = null;
let tries = 0;

/** Resolves once the element is defined, adding Hyvor Talk's script for that when nothing has. */
function load() {
	if (customElements.get(TAG)) return Promise.resolve();
	if (loading) return loading;
	const script = document.createElement('script');
	script.type = 'module';
	script.async = true;
	// A browser may keep a module that failed as failed for its address: a retry asks under another.
	script.src = tries++ ? EMBED + '?retry=' + (tries - 1) : EMBED;
	let timer;
	loading = new Promise((resolve, reject) => {
		const fail = () => reject(new Error('Hyvor Talk could not be loaded from ' + EMBED));
		script.onerror = fail;
		// A request that never answers ends here too, so the region can offer to try again.
		timer = setTimeout(fail, LOAD_WAIT);
		script.onload = () => customElements.whenDefined(TAG).then(resolve);
		document.head.append(script);
	}).then(
		() => clearTimeout(timer),
		(error) => {
			loading = null;
			script.remove();
			throw error;
		}
	);
	return loading;
}

export function mount(target, context) {
	const { websiteId, loading: mode } = context.settings;
	let scheme = context.colorScheme;
	let element = null;
	let disposed = false;
	load().then(
		() => {
			if (disposed || context.signal.aborted) return;
			element = document.createElement(TAG);
			const attributes = {
				'website-id': websiteId,
				'page-id': context.thread,
				'page-url': context.url,
				'page-title': context.title,
				'page-language': languageCode(context.language),
				colors: scheme,
				loading: mode
			};
			for (const [name, value] of Object.entries(attributes)) if (value) element.setAttribute(name, value);
			target.append(element);
		},
		(error) => disposed || context.failed(error)
	);
	return {
		dispose() {
			disposed = true;
			element?.remove();
			element = null;
		},
		setColorScheme(next) {
			scheme = next;
			element?.setAttribute('colors', next);
		}
	};
}
`;

export const HYVOR_TALK_COMMENTS: CommentAdapter = {
  id: 'hyvor-talk',
  name: 'Hyvor Talk',
  setup: { label: 'Hyvor Talk’s setup guide', url: 'https://hyvor.com/talk/docs/install-html' },
  fields: [
    {
      key: 'websiteId',
      label: 'Website ID',
      hint: 'The number in your Hyvor Talk Console, under your website’s settings. You can also paste your embed code here.',
      placeholder: '1234',
      required: true,
      max: 15,
      paste: pastedWebsiteId,
      problem: (v) => (WEBSITE_ID.test(v) ? null : 'Enter your Hyvor Talk Website ID, a number, or paste your embed code.')
    },
    {
      key: 'loading',
      label: 'Loading',
      hint: 'Your own code is for a site that registers Hyvor Talk’s hooks: nothing shows, even after Load comments is pressed, until it calls load() on the comments.',
      options: [
        { value: 'default', label: 'With the comments' },
        { value: 'lazy', label: 'Once scrolled into view' },
        { value: 'manual', label: 'When your own code asks' }
      ]
    }
  ],
  origins: [ORIGIN],
  client: CLIENT
};
