/**
 * A stand-in for a Cusdis server's scripts (#5802), for tests of its client: written for these tests to behave as
 * Cusdis's own do (cusdis.com's `js/cusdis.es.js` and `js/iframe.umd.js`, as served in December 2026) wherever the
 * client depends on it. The page's script runs as a classic script with top-level constants, draws `#cusdis_thread` as it runs unless told
 * not
 * to, keeps one iframe whose listeners go by the first thread it drew, writes a thread's details unescaped into the
 * iframe's inline script, and loads the iframe's script as a module. The iframe's asks the thread's server for its
 * comments, says when it has loaded, and follows the palette it is told.
 */
export const CUSDIS_PAGE_SCRIPT = `window.CUSDIS = {};
const frameDocument = (el) => {
	const host = el.dataset.host || 'https://cusdis.com';
	return '<!DOCTYPE html><html><head><script>window.__DATA__ = ' + JSON.stringify(el.dataset) + '<' + '/script></head>' +
		'<body><div id="root"></div><script src="' + host + '/js/iframe.umd.js" type="module"><' + '/script></body></html>';
};
let onlyFrame;
const tell = (event, data) => {
	if (onlyFrame) onlyFrame.contentWindow.postMessage(JSON.stringify({ from: 'cusdis', event, data }));
};
const draw = (el) => {
	if (!el) return;
	el.innerHTML = '';
	if (!onlyFrame) {
		onlyFrame = document.createElement('iframe');
		const device = matchMedia('(prefers-color-scheme: dark)');
		window.addEventListener('message', (e) => {
			try {
				const said = JSON.parse(e.data);
				if (said.from !== 'cusdis') return;
				if (said.event === 'resize') onlyFrame.style.height = said.data + 'px';
				if (said.event === 'onload' && el.dataset.theme === 'auto') tell('setTheme', device.matches ? 'dark' : 'light');
			} catch {}
		});
		device.addEventListener('change', () => el.dataset.theme === 'auto' && tell('setTheme', device.matches ? 'dark' : 'light'));
	}
	onlyFrame.srcdoc = frameDocument(el);
	el.appendChild(onlyFrame);
};
window.renderCusdis = draw;
window.CUSDIS.renderTo = draw;
window.CUSDIS.setTheme = (theme) => tell('setTheme', theme);
if (window.CUSDIS_PREVENT_INITIAL_RENDER !== true) draw(document.querySelector('#cusdis_thread'));
`;

export const CUSDIS_FRAME_SCRIPT = `(function () {
	const data = window.__DATA__;
	const root = document.querySelector('#root');
	root.dataset.theme = data.theme || 'light';
	window.addEventListener('message', (e) => {
		const said = JSON.parse(e.data);
		if (said.from === 'cusdis' && said.event === 'setTheme') root.dataset.theme = said.data;
	});
	// Its form is there at once, its comments once they come.
	const list = document.createElement('div');
	root.append(list);
	const say = (event, value = {}) => window.parent.postMessage(JSON.stringify({ from: 'cusdis', event, data: value }));
	say('onload');
	fetch(data.host + '/api/open/comments?' + new URLSearchParams({ page: '1', appId: data.appId, pageId: data.pageId }))
		.then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
		.then((answer) => {
			list.textContent = answer.text;
			say('resize', document.documentElement.offsetHeight);
		})
		// Without its comments it shows nothing at all, its form included.
		.catch(() => list.remove());
})();
`;
