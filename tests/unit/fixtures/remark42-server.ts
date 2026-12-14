/**
 * A stand-in for a Remark42 server's scripts (#5800), for tests of its client: written for these tests to behave as
 * Remark42's own `web/embed.js` and `web/iframe.html` do wherever the client depends on them, in two generations:
 * - `modern`, as 1.19 (December 2026): mounts into `config.node`, else the element with the ID `remark42`; as it runs,
 *   mounts a widget by itself only when there is such an element, and dispatches `REMARK42::ready` either way.
 * - `legacy`, as 1.12 to 1.18: ignores `node` and mounts only into `#remark42`, keeping the iframe it finds there; as it
 *   runs, mounts a widget there by itself, and throws when there is none.
 * Both read their server's address from `window.remark_config.host` once, as they run (a TypeError without the global),
 * check the global's `site_id` on every createInstance, write the thread's address into the configuration they are
 * given, set the page-wide `REMARK42.destroy` and `changeTheme` to the newest widget's, and are wrapped as Remark42's
 * bundles are, so a second server's script can run on the same page. A handle's changeTheme writes the global's theme;
 * only the modern one tells a frame its theme again once the frame has started.
 *
 * `window.remark42Log` counts what they did: each run (by server), widgets created and destroyed, and the listeners
 * live now, apart from the frames on the page, so a removed iframe whose listeners stayed is still seen.
 */
export const remark42Embed = (generation: 'modern' | 'legacy') => `(function () {
	const BASE_URL = window.remark_config.host;
	const LEGACY = ${generation === 'legacy'};
	const log = (window.remark42Log ??= { runs: [], created: 0, destroyed: 0, listening: 0 });
	log.runs.push(BASE_URL);
	function createInstance(config) {
		const root = LEGACY ? document.getElementById('remark42') : config?.node ?? document.getElementById('remark42');
		if (!root) throw new Error("Remark42: Can't find root node.");
		if (!window.remark_config) throw new Error('Remark42: Config object is undefined.');
		if (!window.remark_config.site_id) throw new Error('Remark42: Site ID is undefined.');
		config.url = (config.url || location.origin + location.pathname).split('#')[0];
		const { node, ...params } = config;
		let iframe = LEGACY ? root.firstElementChild : null;
		if (!iframe) {
			iframe = document.createElement('iframe');
			iframe.src = BASE_URL + '/web/iframe.html?' + new URLSearchParams(params);
			iframe.style.cssText = 'width: 100%; border: 0';
			root.appendChild(iframe);
		}
		const post = (data) => iframe.contentWindow?.postMessage(JSON.stringify(data), '*');
		const heard = (event) => {
			if (event.source !== iframe.contentWindow) return;
			const data = JSON.parse(event.data);
			if (typeof data.height === 'number') iframe.style.height = data.height + 'px';
			// 1.19 tells a frame that has started its theme again; older releases don't, so a change made before it listened is lost.
			if (data.inited && !LEGACY) post({ theme: config.theme });
		};
		const clicked = () => post({ clickOutside: true });
		window.addEventListener('message', heard);
		document.addEventListener('click', clicked);
		log.created++;
		log.listening++;
		let live = true;
		const handle = {
			destroy() {
				if (!live) return;
				live = false;
				window.removeEventListener('message', heard);
				document.removeEventListener('click', clicked);
				log.listening--;
				log.destroyed++;
				iframe.remove();
			},
			changeTheme(theme) {
				if (!live) return;
				config.theme = theme;
				window.remark_config.theme = theme;
				post({ theme });
			}
		};
		window.REMARK42.changeTheme = handle.changeTheme;
		window.REMARK42.destroy = () => {
			handle.destroy();
			delete window.REMARK42.changeTheme;
			delete window.REMARK42.destroy;
		};
		return handle;
	}
	function init() {
		window.REMARK42 = window.REMARK42 || {};
		window.REMARK42.createInstance = createInstance;
		if (LEGACY) {
			createInstance(window.remark_config);
			window.dispatchEvent(new Event('REMARK42::ready'));
			return;
		}
		try {
			if (window.remark_config.node != null || document.getElementById('remark42')) createInstance(window.remark_config);
		} finally {
			window.dispatchEvent(new Event('REMARK42::ready'));
		}
	}
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
	else init();
})();
`;

/**
 * The widget's own page: says the thread it shows (its address and site, from its query, and its server), in the theme
 * it was given and then told, and tells the page it has started and how tall it is.
 */
export const REMARK42_FRAME = `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script>
	const query = new URLSearchParams(location.search);
	const root = document.getElementById('root');
	root.dataset.theme = query.get('theme') || 'light';
	root.dataset.locale = query.get('locale') || '';
	root.dataset.title = query.get('page_title') || '';
	root.textContent = 'Comments of ' + query.get('url') + ' for ' + query.get('site_id') + ' at ' + location.origin;
	window.addEventListener('message', (event) => {
		const data = JSON.parse(event.data);
		if (data.theme) root.dataset.theme = data.theme;
	});
	parent.postMessage(JSON.stringify({ inited: true, height: document.documentElement.offsetHeight }), '*');
</script></body></html>`;
