/**
 * Studio Help (#5809): the topics the installed app came with, and one article at a time, opened at a section when a
 * reference names one. It lists and reads through `api.help`, which needs no project, network, theme or AI, and never
 * searches, so opening it starts nothing.
 *
 * What is shown changes only once the next page has been read, so following a link never flashes an empty dialog, and a
 * reading that a later one has overtaken is dropped. Each page carries the ones behind it as they were read, so Back
 * returns at once to the place and the link it was left from.
 */
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CircleHelp } from 'lucide-react';
import { parseHelpRef } from '@shared/help-docs/ref';
import type { HelpSectionRead, HelpSectionSummary } from '@shared/help-docs/types';
import { editorDirection, type EditorLocale } from '@shared/i18n/locales';
import { DialogHandoff, Modal, Spinner, dialogOpener, watchDialogs } from '../components/ui';
import { quietFocus } from '../components/Tooltip';
import { DestinationAction } from '../components/DestinationAction';
import { offeredDestination, type DestinationContext, type HelpHere } from '../lib/help-destinations';
import { useI18n } from '../lib/i18n';
import { api, getState, setState, withdrawConfirm } from '../store';
import { HELP_LINK_QUESTION, HelpLink, HelpMarkdown, type OpenHelp } from './HelpMarkdown';

/** A page left for another: what it was and showed, how far it was scrolled and which of its links was followed. */
interface Left {
  ref: string | null;
  top: number;
  /** Where the link goes, and which of the links there it is: a translation may put its links in another order. */
  link: { to: string; nth: number };
  content: Content;
  locale: EditorLocale;
}

/** A page asked for: the topics (`ref` null) or an article. A new object each time, so the same one can be asked for again. */
interface Page {
  ref: string | null;
  /** The pages behind it, the last one first to go back to. */
  behind: readonly Left[];
  /** Gone back to: where it was left. */
  at?: Left;
}

type Content =
  | { kind: 'topics'; topics: HelpSectionSummary[][] }
  | { kind: 'article'; sections: HelpSectionRead[] }
  | { kind: 'missing' }
  | { kind: 'unavailable' };

/** What is on screen: the content read for `page`, in `locale`. */
type Shown = Content & { page: Page; locale: EditorLocale };

async function read(ref: string | null, locale: EditorLocale): Promise<Content> {
  const list = await api.help.list(locale);
  if (list.status !== 'ok' || !list.sections.length) return { kind: 'unavailable' };
  if (ref === null) {
    const topics = new Map<string, HelpSectionSummary[]>();
    for (const s of list.sections) topics.set(s.article, [...(topics.get(s.article) ?? []), s]);
    return { kind: 'topics', topics: [...topics.values()] };
  }
  const wanted = parseHelpRef(ref);
  const own = list.sections.filter((s) => s.article === wanted?.article);
  if (!own.length || (wanted?.section && !own.some((s) => s.ref === ref))) return { kind: 'missing' };
  const sections: HelpSectionRead[] = [];
  const answers = await Promise.all(own.map((s) => api.help.read(s.ref, locale)));
  for (const [i, answer] of answers.entries()) {
    if (answer.status !== 'ok') return { kind: answer.status };
    // Where a section can take the person is taken only from the section asked for (#5812).
    sections.push(answer.section.ref === own[i].ref ? answer.section : { ...answer.section, destinations: [] });
  }
  return { kind: 'article', sections };
}

/** The language some of Help's words are in, said when it isn't the editor's: they are in English until translated. */
const wordsIn = (locale: EditorLocale, editor: EditorLocale) => (locale === editor ? {} : { lang: locale, dir: editorDirection(locale) });

/** The language an article's title is in: the editor's when any of the article is translated. */
const titleLocale = (sections: readonly HelpSectionSummary[], editor: EditorLocale): EditorLocale =>
  sections.some((s) => s.locale === editor) ? editor : sections[0].locale;

/** The reader's links, all of them or those that go `to` one place, in order. */
const linksTo = (root: HTMLElement, to?: string) =>
  [...root.querySelectorAll<HTMLElement>('[data-help-link]')].filter((a) => to === undefined || a.dataset.helpLink === to);

/** Says that words on the page are in English, when the editor isn't. */
function untranslated(shown: Shown | null): 'english.all' | 'english.some' | null {
  if (shown?.kind !== 'article') return null;
  const english = shown.sections.filter((s) => s.locale !== shown.locale).length;
  return !english ? null : english === shown.sections.length ? 'english.all' : 'english.some';
}

const close = () => setState({ modal: null });

/**
 * `start`: the reference to open at; the topics when left out. `here`: where Help is open, which says where its sections
 * can take the person (#5812); none without it.
 */
export function HelpReader({ start, here }: { start?: string; here?: HelpHere }) {
  const { t, locale } = useI18n('help');
  // What opened Help, which a place a section takes the person to gives focus back to (#5812), and Help's own dialog,
  // which that place takes the place of only while it is still the one open.
  const handed = useContext(DialogHandoff);
  const [opener] = useState(() => handed ?? dialogOpener());
  const [own] = useState(() => getState().modal);
  const [page, setPage] = useState<Page>(() => ({ ref: start ?? null, behind: [] }));
  const [shown, setShown] = useState<Shown | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const landed = useRef<Page | null>(null);

  useEffect(() => {
    const { at } = page;
    if (at?.locale === locale) return setShown({ ...at.content, page, locale });
    let live = true;
    const show = (content: Content) => live && setShown({ ...content, page, locale });
    read(page.ref, locale).then(show, () => show({ kind: 'unavailable' }));
    return () => {
      live = false;
    };
  }, [page, locale]);

  // Each page is landed on once, as it first shows: read again in another language, it stays where the reader is.
  useLayoutEffect(() => {
    const root = body.current;
    const scroller = root?.closest<HTMLElement>('.modal-body');
    if (!root || !scroller || !shown || landed.current === shown.page) return;
    const first = landed.current === null;
    const { ref, at } = shown.page;
    const heading =
      [...root.querySelectorAll<HTMLElement>('[data-help-heading]')].find((h) => h.dataset.helpHeading === ref) ??
      root.querySelector<HTMLElement>('[data-help-heading]');
    const links = linksTo(root, at?.link.to);
    const followed = at && links[at.link.nth];
    if (at) scroller.scrollTop = at.top;
    else if (heading && shown.kind === 'article') heading.scrollIntoView({ block: 'start' });
    else scroller.scrollTop = 0;
    // Opened on the topics, focus starts on the first of them, as a dialog's does on its first control.
    const target = followed || (first && shown.kind === 'topics' ? links[0] : heading);
    if (!target) return void (landed.current = shown.page);
    // Read in another language since, the page may be longer or shorter than it was.
    if (at) target.scrollIntoView({ block: 'nearest' });
    const focus = () => {
      landed.current = shown.page;
      quietFocus(target, { preventScroll: true });
    };
    // A question about a link is open over the reader, which takes no focus until it has gone.
    if (!root.closest('[inert]')) return focus();
    const unwatch = watchDialogs(() => {
      if (root.closest('[inert]')) return;
      unwatch();
      focus();
    });
    return () => void unwatch();
  }, [shown]);

  // Closed for it (a project has arrived), it leaves no question about one of its links behind.
  useEffect(() => () => withdrawConfirm(HELP_LINK_QUESTION), []);

  const latest = useRef(shown);
  latest.current = shown;
  // The page asked for last, which may still be on its way while the one before it shows.
  const asked = useRef(page);
  asked.current = page;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => void (mounted.current = false);
  }, []);
  // As a section's action is pressed: still this dialog, at the page it was pressed on, with no other asked for since.
  const destinationContext = useCallback((): DestinationContext => {
    const at = latest.current?.page;
    return {
      surface: here?.surface ?? 'project',
      opener,
      replacing: own,
      still: () =>
        mounted.current && own?.kind === 'help' && getState().modal === own && !!at && latest.current?.page === at && asked.current === at,
      ...(here?.openWelcomeGuide ? { openWelcomeGuide: here.openWelcomeGuide } : {})
    };
  }, [here, opener, own]);
  const open = useCallback<OpenHelp>((ref, from) => {
    const now = latest.current;
    const root = body.current;
    if (!now || !root) return;
    const { page: leaving, locale: readIn, ...content } = now;
    const { ref: here, behind } = leaving;
    const to = from.dataset.helpLink ?? ref;
    // From what is on screen, not from a page still on its way: pressing a link twice goes there once.
    const left: Left = {
      ref: here,
      top: root.closest('.modal-body')?.scrollTop ?? 0,
      link: { to, nth: linksTo(root, to).indexOf(from) },
      content,
      locale: readIn
    };
    setPage({ ref, behind: ref === here ? behind : [...behind, left] });
  }, []);

  const behind = shown?.page.behind ?? [];
  const last = behind.at(-1);
  const language = untranslated(shown);
  // Opened straight at an article, nothing is behind it: the way on is to all the topics.
  const back = () => setPage(last ? { ref: last.ref, behind: behind.slice(0, -1), at: last } : { ref: null, behind: [] });

  return (
    <Modal
      title={t('title')}
      // In the header, where it shows whichever section the article is opened at.
      subtitle={language && t(language)}
      icon={
        shown && shown.page.ref !== null ? (
          <button type="button" className="btn btn-sm help-back" onClick={back}>
            <ArrowLeft aria-hidden="true" />
            {last ? t('back') : t('allTopics')}
          </button>
        ) : (
          <CircleHelp aria-hidden="true" />
        )
      }
      closeLabel={t('close')}
      onClose={close}
    >
      <div className="help-body" ref={body} aria-busy={shown?.page !== page}>
        {!shown ? (
          <div className="dialog-loading" role="status">
            <Spinner decorative /> {t('loading')}
          </div>
        ) : shown.kind === 'topics' ? (
          <Topics topics={shown.topics} locale={shown.locale} onOpen={open} />
        ) : shown.kind === 'article' ? (
          <Article sections={shown.sections} locale={shown.locale} onOpen={open} here={here} context={destinationContext} />
        ) : shown.kind === 'missing' ? (
          <div className="help-note">
            <h3 data-help-heading="" tabIndex={-1}>
              {t('missing.title')}
            </h3>
            <p>{t('missing.text')}</p>
          </div>
        ) : (
          <div className="help-note">
            <h3 data-help-heading="" tabIndex={-1}>
              {t('unavailable.title')}
            </h3>
            <p>{t('unavailable.text')}</p>
            <button type="button" className="btn btn-sm" onClick={() => setPage({ ...shown.page })}>
              {t('retry')}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Every article, and under it the sections a person can go straight to. */
function Topics({ topics, locale, onOpen }: { topics: HelpSectionSummary[][]; locale: EditorLocale; onOpen: OpenHelp }) {
  const { t } = useI18n('help');
  return (
    <>
      <h3 className="sr-only" data-help-heading="" tabIndex={-1}>
        {t('topics')}
      </h3>
      <ul className="help-topics">
        {topics.map((sections) => (
          <li key={sections[0].article}>
            <HelpLink to={sections[0].article} onOpen={onOpen} {...wordsIn(titleLocale(sections, locale), locale)}>
              {sections[0].articleTitle}
            </HelpLink>
            <ul>
              {sections
                .filter((s) => s.anchor !== null)
                .map((s) => (
                  <li key={s.ref}>
                    <HelpLink to={s.ref} onOpen={onOpen} {...wordsIn(s.locale, locale)}>
                      {s.heading}
                    </HelpLink>
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * A whole article, its sections in order, each heading somewhere a reference can land, and under a section the one place
 * it can take the person from `here`, when it names one.
 */
function Article({
  sections,
  locale,
  onOpen,
  here,
  context
}: {
  sections: HelpSectionRead[];
  locale: EditorLocale;
  onOpen: OpenHelp;
  here?: HelpHere;
  context: () => DestinationContext;
}) {
  return (
    <article className="help-article">
      <h3 data-help-heading={sections[0].article} tabIndex={-1} {...wordsIn(titleLocale(sections, locale), locale)}>
        {sections[0].articleTitle}
      </h3>
      {sections.map((s) => (
        <section key={s.ref} {...wordsIn(s.locale, locale)}>
          {s.anchor !== null && (
            <h4 data-help-heading={s.ref} tabIndex={-1}>
              {s.heading}
            </h4>
          )}
          <HelpMarkdown source={s.markdown} onOpen={onOpen} />
          <SectionAction section={s} locale={locale} here={here} context={context} />
        </section>
      ))}
    </article>
  );
}

/** The place a section can take the person from where Help is open, in the editor's language whatever the article's. */
function SectionAction({
  section,
  locale,
  here,
  context
}: {
  section: HelpSectionRead;
  locale: EditorLocale;
  here?: HelpHere;
  context: () => DestinationContext;
}) {
  const to = here ? offeredDestination(section.destinations, here.surface) : null;
  if (!here || !to) return null;
  return (
    <DestinationAction
      destination={to}
      surface={here.surface}
      context={context}
      {...(section.locale === locale ? {} : { lang: locale, dir: editorDirection(locale) })}
    />
  );
}
