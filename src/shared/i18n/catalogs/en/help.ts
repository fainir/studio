import type { Catalog } from '../../types';

/** Studio Help's own words, around its articles (documentation/). */
export default {
  title: 'Studio Help',
  topics: 'Topics',
  back: 'Back',
  allTopics: 'All topics',
  close: 'Close',
  loading: 'Opening Help…',
  retry: 'Try again',
  'english.all': 'This topic hasn’t been translated yet, so it is in English.',
  'english.some': 'Some of this topic hasn’t been translated yet, so those parts are in English.',
  'missing.title': 'This page isn’t in Help',
  'missing.text': 'It may have been moved or removed. Look for it in the list of topics instead.',
  'unavailable.title': 'Help can’t be opened',
  'unavailable.text':
    'The articles that come with SiteOrigin Studio couldn’t be read. If this keeps happening, install SiteOrigin Studio again.'
} as const satisfies Catalog;
