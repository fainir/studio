/**
 * Cusdis (#5802): small, privacy-conscious comments from Cusdis Cloud or the author's own server, shown in an iframe.
 *
 * Its client works with Cusdis's own script, `<host>/js/cusdis.es.js`, which is made for a page with one thread and no
 * moves between pages: it can run only once on a page (top-level constants), keeps one iframe for good, and never takes
 * its listeners away. So each thread runs it in a hidden frame of its own, where `CUSDIS.renderTo` writes the thread's
 * iframe page, and that frame goes with everything the script left in it. The client then shows that page in a new
 * iframe and does the little the script would do for it: keeps it as tall as its comments, and tells it its palette, which is
 * the page's own (Cusdis's `auto` follows the device, never the site's Light/Dark switch).
 *
 * Two things in the page it writes are put right: the thread's details are escaped, since Cusdis writes them into an
 * inline script as they are, and `iframe.umd.js` loads as the plain script it is rather than as a module, which a
 * browser refuses from another origin without the CORS headers a self-hosted Cusdis does not send.
 */
import type { CommentAdapter } from './comments';

const CUSDIS_CLOUD = 'https://cusdis.com';

/** A Cusdis App ID: the UUID its server gives a website, which it looks up exactly as written. */
const APP_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const CLIENT = `const CLOUD = '${CUSDIS_CLOUD}';

/** A hidden frame of the page's own that runs Cusdis's script, which draws nothing until it is asked. */
function scriptFrame(host) {
	const frame = document.createElement('iframe');
	frame.style.display = 'none';
	frame.srcdoc =
		'<!doctype html><script>window.CUSDIS_PREVENT_INITIAL_RENDER = true</script><script src="' + host + '/js/cusdis.es.js"></script>';
	return frame;
}

/** The page Cusdis's iframe holds for a thread, as its own script writes it, made safe and able to load from any server. */
function threadPage(cusdis, thread) {
	const drawn = document.createElement('div');
	Object.assign(drawn.dataset, thread.dataset);
	cusdis.renderTo(drawn);
	const page = drawn.querySelector('iframe')?.srcdoc;
	if (!page) throw new Error('Cusdis drew no comments');
	// Cusdis writes the thread's details into an inline script as they are: a title must not end it.
	const details = JSON.stringify(drawn.dataset);
	if (details.includes('<') && !page.includes(details)) throw new Error('Cusdis wrote the comments in a way that is not known');
	return page
		.replace(details, () => details.replace(/</g, '\\\\u003c'))
		.replace(/(<script src="[^"]*") type="module"/, '$1');
}

export function mount(target, context) {
	const host = context.settings.host || CLOUD;
	const { theme } = context.settings;
	const fixed = theme === 'light' || theme === 'dark';
	let scheme = fixed ? theme : context.colorScheme;
	let disposed = false;
	const thread = document.createElement('div');
	thread.id = 'cusdis_thread';
	Object.assign(thread.dataset, {
		host,
		appId: context.settings.appId,
		pageId: context.thread,
		pageUrl: context.url,
		pageTitle: context.title,
		theme: scheme
	});
	const loader = scriptFrame(host);
	const frame = document.createElement('iframe');
	frame.title = 'Cusdis';
	frame.style.cssText = 'display: block; width: 100%; border: 0';

	const paint = () => frame.contentWindow?.postMessage(JSON.stringify({ from: 'cusdis', event: 'setTheme', data: scheme }), location.origin);
	// As tall as what it shows, however wide the page is: Cusdis says its height only as its comments change.
	const sized = new ResizeObserver(() => {
		const height = frame.contentDocument?.documentElement.offsetHeight;
		if (height) frame.style.height = height + 'px';
	});
	// Cusdis takes everything it shows away when its comments can't be fetched.
	const emptied = new MutationObserver(() => check());
	const check = () => {
		const root = frame.contentDocument?.querySelector('#root');
		if (!root?.firstElementChild) fail(new Error('Cusdis could not show its comments from ' + host));
		return root;
	};
	const heard = (event) => {
		if (event.source !== frame.contentWindow || typeof event.data !== 'string') return;
		let message;
		try {
			message = JSON.parse(event.data);
		} catch {
			return;
		}
		// It listens for its palette from now on: one that changed as it loaded is told again.
		if (message?.from === 'cusdis' && message.event === 'onload') paint();
	};
	const dispose = () => {
		disposed = true;
		sized.disconnect();
		emptied.disconnect();
		window.removeEventListener('message', heard);
		loader.remove();
		thread.remove();
	};
	const fail = (error) => {
		if (disposed) return;
		// The region hears of it first, while focus is still where it was.
		context.failed(error);
		dispose();
	};

	loader.onload = () => {
		if (disposed) return;
		const cusdis = loader.contentWindow?.CUSDIS;
		if (typeof cusdis?.renderTo !== 'function') return fail(new Error('Cusdis could not be loaded from ' + host));
		try {
			frame.srcdoc = threadPage(cusdis, thread);
		} catch (error) {
			return fail(error);
		}
		loader.remove();
		window.addEventListener('message', heard);
		thread.append(frame);
	};
	// Its script has run by now, and drawn its form at least.
	frame.onload = () => {
		const root = check();
		if (disposed) return;
		emptied.observe(root, { childList: true });
		sized.observe(frame.contentDocument.documentElement);
	};
	target.append(thread, loader);
	return {
		dispose,
		setColorScheme(next) {
			if (fixed) return;
			scheme = thread.dataset.theme = next;
			paint();
		}
	};
}
`;

export const CUSDIS_COMMENTS: CommentAdapter = {
  id: 'cusdis',
  name: 'Cusdis',
  fields: [
    {
      key: 'appId',
      label: 'App ID',
      hint: 'In your Cusdis dashboard, open the website’s embed code and copy its data-app-id.',
      placeholder: '00000000-0000-0000-0000-000000000000',
      required: true,
      max: 36,
      problem: (v) =>
        APP_ID.test(v)
          ? null
          : 'Enter the App ID from your Cusdis embed code: 32 lowercase letters and digits in five groups, joined by hyphens.'
    },
    {
      key: 'host',
      label: 'Server address',
      hint: 'Only for a Cusdis you host yourself. Leave it empty for Cusdis Cloud.',
      placeholder: CUSDIS_CLOUD,
      kind: 'host',
      replaces: CUSDIS_CLOUD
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
  origins: [CUSDIS_CLOUD],
  client: CLIENT
};
