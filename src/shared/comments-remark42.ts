/**
 * Remark42 (#5800): privacy-focused comments from the author's own Remark42 server, which SiteOrigin Studio connects to
 * and never runs. It has no hosted service, so its server's address is required.
 *
 * Its client loads the server's `web/embed.js` once for the page (a classic script on every Remark42 release: the
 * newer ones answer it with their module build, which carries no module syntax) and mounts each entry's thread with the
 * script's own `REMARK42.createInstance`, destroying the last one's first. The script is made for that, within limits
 * the client works around:
 * - It reads its server's address from `window.remark_config.host` once, as it runs, so a page that comes to need a
 *   second server runs that server's script too, never while the first's is still on its way, and keeps each script's
 *   `createInstance`.
 * - Every release before 1.19 ignores the element it is given and mounts into the one with the ID `remark42`, and as it
 *   runs mounts a widget there by itself (and throws when there is none). So the thread's element has that ID while it
 *   is the one to mount into, and the widget the script mounts as it runs is the first thread's own, taken away with
 *   the script's page-wide `REMARK42.destroy` (the only way to reach it).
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
	if (primary === 'pt' && /^pt-br\\b/.test(tag)) return 'bp';
	if (primary === 'zh' && /^zh-(tw|hk|mo|hant)\\b/.test(tag)) return 'zh-tw';
	if (primary === 'uk') return 'ua';
	return LOCALES.includes(primary) ? primary : 'en';
}

/** Each server's \`createInstance\`, once its script has run. */
const servers = new Map();
/** The script on its way: its server, and the thread it mounts as it runs (that server's thread on the page, if any). */
let loading = null;
/** The thread on the page now: at most one, since an entry page has one comment region. */
let live = null;

const ID = 'remark42';

/** Whether an element of the page's own already has the ID Remark42 mounts into, so it would mount there instead. */
function taken(thread) {
	const other = document.getElementById(ID);
	return !!other && other !== thread.node;
}

/**
 * Runs \`call\` with \`thread\` as the one Remark42 is told of, and puts back what was there after: its settings in
 * \`window.remark_config\` (which the script checks, and a handle's changeTheme writes to) and its element as the one
 * with the ID the script mounts into. Never left behind, so a script still on its way reads only its own server's, and
 * the global holds a thread only while a script that reads it is on its way.
 */
function as(thread, call) {
	const config = window.remark_config;
	const named = thread.node.id === ID;
	window.remark_config = thread.config;
	thread.node.id = ID;
	try {
		return call();
	} finally {
		restore(config);
		if (!named) thread.node.removeAttribute('id');
	}
}

function restore(config) {
	if (config === undefined) delete window.remark_config;
	else window.remark_config = config;
}

/** Makes \`thread\` the one the script on its way mounts as it runs: its settings and its element are there for it to read. */
function claim(thread) {
	if (loading.thread && loading.thread !== thread) loading.thread.node.removeAttribute('id');
	loading.thread = thread;
	thread.node.id = ID;
	window.remark_config = thread.config;
}

/** Says the thread could not load: it is no longer the one to mount, so nothing loads for it again until the region asks. */
function fail(thread, error) {
	if (thread.gone) return;
	if (live === thread) live = null;
	thread.context.failed(error);
}

/** Mounts the thread on the page, or loads its server's script for it, unless another server's is on its way. */
function next() {
	const thread = live;
	if (!thread || thread.handle) return;
	if (taken(thread)) return fail(thread, new Error('Remark42 can’t mount: the page has another element with the ID ' + ID));
	const create = servers.get(thread.host);
	if (create) {
		try {
			thread.handle = as(thread, () => create({ ...thread.config }));
		} catch (error) {
			fail(thread, error);
		}
		return;
	}
	if (loading) {
		// The same server's script mounts it as it runs; another server's waits, as that script reads its address then.
		if (loading.host === thread.host) claim(thread);
		return;
	}
	const host = thread.host;
	const script = document.createElement('script');
	script.src = host + '/web/embed.js';
	script.async = true;
	loading = { host, script, thread: null };
	// What another server's script left is not this one's.
	if (window.REMARK42) for (const key of ['createInstance', 'destroy', 'changeTheme']) delete window.REMARK42[key];
	claim(thread);
	const settle = (error) => {
		if (loading?.script !== script) return;
		const { thread } = loading;
		loading = null;
		thread?.node.removeAttribute('id');
		// It has read what it needs: nothing of a thread is left behind in the global.
		delete window.remark_config;
		const remark = window.REMARK42;
		const create = typeof remark?.createInstance === 'function' ? remark.createInstance : null;
		if (create) servers.set(host, create);
		else script.remove();
		if (thread && !thread.gone && !thread.handle) {
			if (!create) fail(thread, error ?? new Error('Remark42 could not be loaded from ' + host));
			// The widget its script mounted by itself as it ran, into this thread's element, reached only page-wide.
			else if (thread.node.querySelector('iframe')) {
				const { destroy, changeTheme } = remark;
				thread.handle = {
					destroy: () => (typeof destroy === 'function' ? destroy() : thread.node.replaceChildren()),
					changeTheme: (theme) => typeof changeTheme === 'function' && changeTheme(theme)
				};
			}
		}
		next();
	};
	script.onload = () =>
		// A script that runs while the page is still loading mounts once it has.
		document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', () => settle(), { once: true }) : settle();
	script.onerror = () => settle(new Error('Remark42 could not be loaded from ' + host));
	document.head.append(script);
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
	next();
	return {
		dispose() {
			if (thread.gone) return;
			thread.gone = true;
			if (live === thread) live = null;
			if (loading?.thread === thread) loading.thread = null;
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
        SITE_ID.test(v)
          ? null
          : 'Enter a Site ID from your Remark42 server’s SITE setting: letters, digits, dots, hyphens and underscores.'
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
