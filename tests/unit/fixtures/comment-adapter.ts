/**
 * A comment provider for tests of collection comments (#5768, shared/comments.ts): served from the author's own
 * address (a host field, as a self-hosted Remark42's), with a required site ID, an optional theme, and code of its own
 * from a fixed origin. Register it with registerCommentAdapter and take it away again after.
 *
 * Its client (#5779) keeps a record of each mount in `window.fixtureComments` (what it was told, how often it was
 * disposed, each palette it was moved to), asks the author's own server for the thread, and adds the answer only while
 * its signal holds, as a provider's script would.
 */
import type { CommentAdapter } from '@shared/comments';

/** A client that adds nothing and takes nothing away, for the providers the tests only name. */
const QUIET_CLIENT = `export function mount() {
	return { dispose() {} };
}
`;

export const FIXTURE_CLIENT = `export function mount(target, context) {
	const records = (window.fixtureComments ??= []);
	const record = { ...context, signal: undefined, failed: undefined, settings: { ...context.settings }, disposed: 0, schemes: [], answered: false };
	records.push(record);
	// What the test calls for a service that fails after its comments have mounted.
	(window.fixtureFails ??= []).push(context.failed);
	const thread = document.createElement('div');
	thread.className = 'fixture-thread';
	thread.dataset.thread = context.thread;
	thread.dataset.scheme = context.colorScheme;
	target.append(thread);
	fetch(context.settings.host + '/thread?id=' + encodeURIComponent(context.thread), { signal: context.signal })
		.then((r) => r.text())
		.then((text) => {
			if (context.signal.aborted) return;
			record.answered = true;
			thread.textContent = text;
		})
		.catch(() => {});
	return {
		dispose() {
			record.disposed++;
			thread.remove();
		},
		setColorScheme(scheme) {
			record.schemes.push(scheme);
			thread.dataset.scheme = scheme;
		}
	};
}
`;

export const FIXTURE_COMMENTS: CommentAdapter = {
  id: 'fixture-comments',
  name: 'Fixture Comments',
  fields: [
    { key: 'host', label: 'Server address', kind: 'host', required: true, placeholder: 'https://comments.example.com' },
    {
      key: 'siteId',
      label: 'Site ID',
      required: true,
      max: 40,
      problem: (v) => (/^[a-z0-9_-]+$/i.test(v) ? null : 'Fixture Comments’ Site ID is letters, digits, hyphens and underscores.')
    },
    { key: 'theme', label: 'Theme' }
  ],
  origins: ['https://cdn.fixture-comments.example'],
  client: FIXTURE_CLIENT
};

/** Another provider served from the author's own address, to switch to at the same address. */
export const OTHER_SELF_HOSTED: CommentAdapter = {
  id: 'other-self-hosted',
  name: 'Other Self-Hosted',
  fields: [
    { key: 'server', label: 'Server', kind: 'host', required: true },
    { key: 'mirror', label: 'Mirror', kind: 'host' }
  ],
  origins: [],
  client: QUIET_CLIENT
};

/** A second provider with no address of the author's own: its code comes only from its own origin. */
export const HOSTED_COMMENTS: CommentAdapter = {
  id: 'hosted-comments',
  name: 'Hosted Comments',
  fields: [{ key: 'shortname', label: 'Shortname', required: true }],
  origins: ['https://hosted-comments.example'],
  client: QUIET_CLIENT
};
