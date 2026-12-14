/**
 * Studio Help (#5809): the topics the installed app came with, and one article at a time, opened at a section when a
 * reference names one. It lists and reads through `api.help`, which needs no project, network, theme or AI, and never
 * searches, so opening it starts nothing.
 *
 * What is shown changes only once the next page has been read, so following a link never flashes an empty dialog, and a
 * reading that a later one has overtaken is dropped. Each page carries the ones behind it, so Back returns to the place
 * and the link it was left from.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CircleHelp } from 'lucide-react';
import { parseHelpRef } from '@shared/help-docs/ref';
import type { HelpSectionRead, HelpSectionSummary } from '@shared/help-docs/types';
import { editorDirection, type EditorLocale } from '@shared/i18n/locales';
import { Modal, Spinner } from '../components/ui';
import { quietFocus } from '../components/Tooltip';
import { useI18n } from '../lib/i18n';
import { api, setState, withdrawConfirm } from '../store';
import { HELP_LINK_QUESTION, HelpLink, HelpMarkdown, type OpenHelp } from './HelpMarkdown';

/** A page left for another: what it was, how far it was scrolled and which of its links was followed. */
interface Left {
  ref: string | null;
  top: number;
  link: number;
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
  if (ref === null) return { kind: 'topics', topics: [...Map.groupBy(list.sections, (s) => s.article).values()] };
  const wanted = parseHelpRef(ref);
  const own = list.sections.filter((s) => s.article === wanted?.article);
  if (!own.length || (wanted?.section && !own.some((s) => s.ref === ref))) return { kind: 'missing' };
  const sections: HelpSectionRead[] = [];
  for (const answer of await Promise.all(own.map((s) => api.help.read(s.ref, locale)))) {
    if (answer.status !== 'ok') return { kind: answer.status };
    sections.push(answer.section);
  }
  return { kind: 'article', sections };
}

/** The language some of Help's words are in, said when it isn't the editor's: they are in English until translated. */
const wordsIn = (locale: EditorLocale, editor: EditorLocale) => (locale === editor ? {} : { lang: locale, dir: editorDirection(locale) });

/** The language an article's title is in: the editor's when any of the article is translated. */
const titleLocale = (sections: readonly HelpSectionSummary[], editor: EditorLocale): EditorLocale =>
  sections.some((s) => s.locale === editor) ? editor : sections[0].locale;

const close = () => setState({ modal: null });

/** `start`: the reference to open at; the topics when left out. */
export function HelpReader({ start }: { start?: string }) {
  const { t, locale } = useI18n('help');
  const [page, setPage] = useState<Page>(() => ({ ref: start ?? null, behind: [] }));
  const [shown, setShown] = useState<Shown | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const landed = useRef<Page | null>(null);

  useEffect(() => {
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
    landed.current = shown.page;
    const { ref, at } = shown.page;
    const links = [...root.querySelectorAll<HTMLElement>('[data-help-link]')];
    const heading =
      [...root.querySelectorAll<HTMLElement>('[data-help-heading]')].find((h) => h.dataset.helpHeading === ref) ??
      root.querySelector<HTMLElement>('[data-help-heading]');
    if (at) scroller.scrollTop = at.top;
    else if (heading && shown.kind === 'article') heading.scrollIntoView({ block: 'start' });
    else scroller.scrollTop = 0;
    // Opened on the topics, focus starts on the first of them, as a dialog's does on its first control.
    const target = (at && links[at.link]) || (first && shown.kind === 'topics' ? links[0] : heading);
    if (target) quietFocus(target, { preventScroll: true });
  }, [shown]);

  // Closed for it (a project has arrived), it leaves no question about one of its links behind.
  useEffect(() => () => withdrawConfirm(HELP_LINK_QUESTION), []);

  const latest = useRef(shown);
  latest.current = shown;
  const open = useCallback<OpenHelp>((ref, from) => {
    const now = latest.current;
    const root = body.current;
    if (!now || !root) return;
    const { ref: here, behind } = now.page;
    // From what is on screen, not from a page still on its way: pressing a link twice goes there once.
    const left: Left = {
      ref: here,
      top: root.closest('.modal-body')?.scrollTop ?? 0,
      link: [...root.querySelectorAll('[data-help-link]')].indexOf(from)
    };
    setPage({ ref, behind: ref === here ? behind : [...behind, left] });
  }, []);

  const behind = shown?.page.behind ?? [];
  const last = behind.at(-1);
  // Opened straight at an article, nothing is behind it: the way on is to all the topics.
  const back = () => setPage(last ? { ref: last.ref, behind: behind.slice(0, -1), at: last } : { ref: null, behind: [] });

  return (
    <Modal
      title={t('title')}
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
          <Article sections={shown.sections} locale={shown.locale} onOpen={open} />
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

/** A whole article, its sections in order, each heading somewhere a reference can land. */
function Article({ sections, locale, onOpen }: { sections: HelpSectionRead[]; locale: EditorLocale; onOpen: OpenHelp }) {
  const { t } = useI18n('help');
  const english = sections.filter((s) => s.locale !== locale).length;
  return (
    <article className="help-article">
      <h3 data-help-heading={sections[0].article} tabIndex={-1} {...wordsIn(titleLocale(sections, locale), locale)}>
        {sections[0].articleTitle}
      </h3>
      {english > 0 && <p className="help-language">{english === sections.length ? t('english.all') : t('english.some')}</p>}
      {sections.map((s) => (
        <section key={s.ref} {...wordsIn(s.locale, locale)}>
          {s.anchor !== null && (
            <h4 data-help-heading={s.ref} tabIndex={-1}>
              {s.heading}
            </h4>
          )}
          <HelpMarkdown source={s.markdown} onOpen={onOpen} />
        </section>
      ))}
    </article>
  );
}
