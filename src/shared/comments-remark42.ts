/**
 * Remark42 (#5800): privacy-focused comments from the author's own Remark42 server, which SiteOrigin Studio connects to
 * and never runs. It has no hosted service, so its server's address is required.
 *
 * Its client loads the server's `web/embed.js` once for the page (a classic script on every Remark42 release: the
 * newer ones answer it with their module build, which carries no module syntax) and mounts each entry's thread with the
 * script's own `REMARK42.createInstance`, destroying the last one's first. The script is made for that, within limits
 * the client works around:
 * - It reads its server's address from `window.remark_config.host` once, as it runs, so a page that comes to need a
 *   second server runs that server's script too, and keeps each script's `createInstance`. The global holds a thread
 *   only while Remark42 reads it, and what a page of the author's own had there is put back.
 * - Every release before 1.19 ignores the element it is given and mounts into the one with the ID `remark42`, and as it
 *   runs mounts a widget there by itself (and throws when there is none). So the thread's element has that ID while
 *   Remark42 mounts into it, the widget the script mounts as it runs is the thread's own (taken away with the script's
 *   page-wide `REMARK42.destroy`, the only way to reach it), and a script whose thread goes before it runs is moved
 *   out of the page, so it never does.
 * Its palette is the page's own unless the collection chose one: Remark42's `auto` follows the device, never the site's
 * Light/Dark switch, so it is told `light` or `dark` and moved in place.
 */
import type { CommentAdapter } from './comments';

/** A Remark42 site ID, as its server's SITE setting lists it (it names the server's database file). */
const SITE_ID = /^[A-Za-z0-9._-]+$/;

/** The languages Remark42 shows its comments in, by the codes every release takes (newer ones take `uk` and `pt-BR` too). */
const LOCALES = [
  'en',
  'ru',
  'de',
  'fi',
  'es',
  'zh',
  'tr',
  'bg',
  'ua',
  'pl',
  'vi',
  'be',
  'fr',
  'ja',
  'ko',
  'bp',
  'it',
  'ar',
  'zh-tw',
  'th',
  'cs',
  'fa',
  'mk',
  'ro',
  'sv',
  'he',
  'nl',
  'is',
  'hu'
];

const CLIENT = `const LOCALES = ${JSON.stringify(LOCALES)};

/** Remark42's code for the language of the entry's page, or English when it has none. */
function locale(language) {
	const tag = String(language || '').toLowerCase();
	const [primary] = tag.split('-');
	// Remark42's one Portuguese is Brazil's.
	if (primary === 'pt') return 'bp';
	if (primary === 'zh' && /^zh-(tw|hk|mo|hant)\\b/.test(tag)) return 'zh-tw';
	if (primary === 'uk') return 'ua';
	return LOCALES.includes(primary) ? primary : 'en';
}

/** Each server's \`createInstance\`, once its script has run. */
const servers = new Map();
/**
 * The script on its way: the thread it was started for (the one on the page, which it mounts as it runs), and what of
 * the page's own it set aside to be put back.
 */
let loading = null;
/** The thread on the page now: at most one, since an entry page has one comment region. */
let live = null;

const ID = 'remark42';
const GLOBAL = 'remark_config';
const METHODS = ['createInstance', 'destroy', 'changeTheme'];

/** The page's \`window.remark_config\` as it is now (a page of the author's may declare its own), to be put back after. */
const held = () => ({ had: Object.hasOwn(window, GLOBAL), value: window[GLOBAL] });
function putBack({ had, value }) {
	if (had) window[GLOBAL] = value;
	else delete window[GLOBAL];
}

/** Whether an element of the page's own already has the ID Remark42 mounts into, so it would mount there instead. */
function taken(thread) {
	const other = document.getElementById(ID);
	return !!other && other !== thread.node;
}

/**
 * Runs \`call\` with \`thread\` as the one Remark42 is told of, and puts back what was there after: its settings in
 * \`window.remark_config\` (which the script checks, and a handle's changeTheme writes to) and its element as the one
 * with the ID the script mounts into. The global holds a thread only while Remark42 reads it.
 */
function as(thread, call) {
	const config = held();
	const named = thread.node.id === ID;
	window[GLOBAL] = thread.config;
	thread.node.id = ID;
	try {
		return call();
	} finally {
		putBack(config);
		if (!named) thread.node.removeAttribute('id');
	}
}

/**
 * Says the thread could not load: it is no longer the one to mount, so nothing loads for it again until the region
 * asks. As \`mount\` runs, by throwing, so the region hears of it once \`mount\` has returned or thrown, never before.
 */
function fail(thread, error) {
	if (thread.gone) return;
	if (live === thread) live = null;
	if (thread.mounting) throw error;
	thread.context.failed(error);
}

/** Mounts the thread on the page with its server's script, loading that first when the page has not run it yet. */
function next() {
	const thread = live;
	// A script on its way is the live thread's own (it goes with any other): it mounts that thread as it runs.
	if (!thread || thread.handle || loading) return;
	if (taken(thread)) return fail(thread, new Error('Remark42 can’t mount: the page has another element with the ID ' + ID));
	const create = servers.get(thread.host);
	if (!create) {
		// A script run while the page is still parsing puts its mounting off until it has, out of reach of abandon: it is
		// added only once the page has parsed.
		if (document.readyState === 'loading') return void document.addEventListener('DOMContentLoaded', () => next(), { once: true });
		return load(thread);
	}
	try {
		thread.handle = as(thread, () => create({ ...thread.config }));
	} catch (error) {
		// A script that can't mount is loaded afresh on a retry rather than kept.
		servers.delete(thread.host);
		fail(thread, error);
	}
}

/** Loads the thread's server's script, which reads the server's address from the global and mounts the thread as it runs. */
function load(thread) {
	const { host } = thread;
	const script = document.createElement('script');
	script.src = host + '/web/embed.js';
	script.async = true;
	// What another server's script, or the page's own, published is set aside, so only this one's counts.
	const remark = window.REMARK42;
	const methods = remark ? Object.fromEntries(METHODS.filter((key) => Object.hasOwn(remark, key)).map((key) => [key, remark[key]])) : {};
	if (remark) for (const key of METHODS) delete remark[key];
	const config = held();
	loading = { thread, script, config, methods };
	thread.node.id = ID;
	window[GLOBAL] = thread.config;
	const settle = (error) => {
		if (loading?.script !== script) return;
		loading = null;
		thread.node.removeAttribute('id');
		putBack(config);
		const remark = window.REMARK42;
		const create = typeof remark?.createInstance === 'function' ? remark.createInstance : null;
		if (!create) {
			script.remove();
			if (remark) Object.assign(remark, methods);
			return fail(thread, error ?? new Error('Remark42 could not be loaded from ' + host));
		}
		servers.set(host, create);
		// The widget its script mounted by itself as it ran, into this thread's element, reached only page-wide.
		if (thread.node.querySelector('iframe')) {
			const { destroy, changeTheme } = remark;
			thread.handle = {
				destroy: () => (typeof destroy === 'function' ? destroy() : thread.node.replaceChildren()),
				changeTheme: (theme) => typeof changeTheme === 'function' && changeTheme(theme)
			};
		}
		next();
	};
	script.onload = () => settle();
	script.onerror = () => settle(new Error('Remark42 could not be loaded from ' + host));
	document.head.append(script);
}

/**
 * Lets the script on its way go with the thread it was for: moved to a document of its own before it runs, it never
 * does (a script runs only in the document it was added to), so it mounts nothing, anywhere, and throws nothing; and
 * one that ran before its load was heard has its widget taken away. What it set aside is put back.
 */
function abandon() {
	const { thread, script, config, methods } = loading;
	loading = null;
	script.onload = script.onerror = null;
	document.implementation.createHTMLDocument('').body.append(script);
	if (thread.node.querySelector('iframe'))
		try {
			window.REMARK42?.destroy?.();
		} catch (error) {
			console.error(error);
		}
	thread.node.removeAttribute('id');
	putBack(config);
	if (window.REMARK42) Object.assign(window.REMARK42, methods);
}

export function mount(target, context) {
	const { host, siteId, theme } = context.settings;
	const fixed = theme === 'light' || theme === 'dark';
	const node = document.createElement('div');
	target.append(node);
	const thread = {
		host,
		node,
		context,
		handle: null,
		gone: false,
		config: {
			host,
			site_id: siteId,
			url: context.url,
			page_title: context.title,
			locale: locale(context.language),
			theme: fixed ? theme : context.colorScheme
		}
	};
	live = thread;
	thread.mounting = true;
	try {
		next();
	} finally {
		thread.mounting = false;
	}
	return {
		dispose() {
			if (thread.gone) return;
			thread.gone = true;
			if (live === thread) live = null;
			if (loading?.thread === thread) abandon();
			const handle = thread.handle;
			thread.handle = null;
			try {
				handle?.destroy();
			} finally {
				node.remove();
			}
		},
		setColorScheme(scheme) {
			if (fixed || thread.gone) return;
			thread.config.theme = scheme;
			const handle = thread.handle;
			if (handle) as(thread, () => handle.changeTheme(scheme));
		}
	};
}
`;

export const REMARK42_COMMENTS: CommentAdapter = {
  id: 'remark42',
  name: 'Remark42',
  fields: [
    {
      key: 'host',
      label: 'Server address',
      hint: 'The address your Remark42 server is served from, its REMARK_URL setting.',
      placeholder: 'https://remark42.example.com',
      kind: 'host',
      required: true
    },
    {
      key: 'siteId',
      label: 'Site ID',
      hint: 'One of the sites in your Remark42 server’s SITE setting. Remark42’s own default is remark.',
      placeholder: 'remark',
      required: true,
      max: 64,
      problem: (v) =>
        SITE_ID.test(v) ? null : 'Enter a Site ID from your Remark42 server’s SITE setting: letters, digits, dots, hyphens and underscores.'
    },
    {
      key: 'theme',
      label: 'Theme',
      options: [
        { value: 'auto', label: 'Match the page' },
        { value: 'light', label: 'Light' },
        { value: 'dark', label: 'Dark' }
      ]
    }
  ],
  origins: [],
  client: CLIENT
};
