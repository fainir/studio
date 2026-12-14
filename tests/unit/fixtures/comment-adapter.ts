/**
 * A comment provider for tests of collection comments (#5768, shared/comments.ts): served from the author's own
 * address (a host field, as a self-hosted Remark42's), with a required site ID, an optional theme, and code of its own
 * from a fixed origin. Register it with registerCommentAdapter and take it away again after.
 */
import type { CommentAdapter } from '@shared/comments';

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
  origins: ['https://cdn.fixture-comments.example']
};

/** Another provider served from the author's own address, to switch to at the same address. */
export const OTHER_SELF_HOSTED: CommentAdapter = {
  id: 'other-self-hosted',
  name: 'Other Self-Hosted',
  fields: [
    { key: 'server', label: 'Server', kind: 'host', required: true },
    { key: 'mirror', label: 'Mirror', kind: 'host' }
  ],
  origins: []
};

/** A second provider with no address of the author's own: its code comes only from its own origin. */
export const HOSTED_COMMENTS: CommentAdapter = {
  id: 'hosted-comments',
  name: 'Hosted Comments',
  fields: [{ key: 'shortname', label: 'Shortname', required: true }],
  origins: ['https://hosted-comments.example']
};
