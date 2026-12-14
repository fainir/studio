import { useEffect, useMemo, useState } from 'react';
import { Languages } from 'lucide-react';
import { directionIn, pageDirection, pageLanguage, type TextDirection } from '@shared/languages';
import type { ProjectState } from '@shared/types';
import {
  languageName,
  liveOldAddresses,
  setLanguageKeys,
  translationAddress,
  translationCopyProblem,
  translationLanguageProblem
} from '@shared/translation-copy';
import { normalizeRoute } from '@shared/routes';
import { isDraftPage } from '@engine/published-state';
import { applyOps, getState, setState, toast, useStore } from '../store';
import { Field, Modal } from '../components/ui';
import { BlockedNote, BlockedStatus } from '../components/BlockedNote';
import { projectBlock } from '../lib/blocked';
import { selectPage, setMode } from '../lib/actions';
import { isImeComposing } from '../lib/ime';
import { pageContentLanguage } from '../lib/content-language';
import { languageCodeFor } from './site-details';
import { LanguageSuggestions } from './LanguageSuggestions';
import { Badge, SafeButton } from './Dialogs';

/** The language as typed, by name ("Spanish") or code ("es"), as the code the page saves. */
const codeOf = (typed: string) => languageCodeFor(typed) ?? typed.trim();

/** A title as plain text among the editor's words, inside Unicode's isolate for the way it runs. */
const isolate = (title: string, dir?: TextDirection) => `${dir === 'rtl' ? '\u2067' : dir === 'ltr' ? '\u2066' : '\u2068'}${title}\u2069`;

/**
 * A refusal, with each page title it quotes kept in its own order inside the sentence. A title that pages running
 * different ways share is ordered by its own first letter, since the words don't say which page is meant.
 */
const isolateTitles = (reason: string, st: ProjectState) => {
  const runs = new Map<string, TextDirection | undefined>();
  for (const p of Object.values(st.pages)) {
    const dir = pageDirection(st.site, p);
    runs.set(p.title, !runs.has(p.title) || runs.get(p.title) === dir ? dir : undefined);
  }
  return [...runs].reduce((said, [title, dir]) => said.replaceAll(`“${title}”`, () => `“${isolate(title, dir)}”`), reason);
};

/**
 * Add translation (#4164): the page's version in another language, made in one step from the page's options in Pages
 * or its Language settings. The author picks the language and can change the suggested title and address; the copy is
 * linked to the page as its translation, opens ready to translate, and is one Undo.
 */
export function AddTranslationModal({ pageId }: { pageId: string }) {
  const snap = useStore((s) => s.snapshot);
  const runStatus = useStore((s) => s.runStatus);
  const st = snap?.state;
  const page = st && Object.hasOwn(st.pages, pageId) ? st.pages[pageId] : undefined;
  const [language, setLanguage] = useState('');
  // The title is the page's own until the author types another, so a rename meanwhile is followed.
  const [typedTitle, setTitle] = useState<string | null>(null);
  // A language half typed ("Span") isn't wrong yet: its problem shows once the author leaves the field or tries to add.
  const [leftLanguage, setLeftLanguage] = useState(false);
  // The address follows the language chosen until the author types one of their own.
  const [route, setRoute] = useState<string | null>(null);
  const [draft, setDraft] = useState(true);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => setState({ modal: null });
  // The page was removed meanwhile (an undo, the AI): there is nothing to translate.
  useEffect(() => {
    if (st && !page) setState({ modal: null });
  }, [st, page]);
  // Worked out once per project state, as the address is checked on every key.
  const kept = useMemo(() => (st ? liveOldAddresses(st) : new Set<string>()), [st]);
  if (!snap || !st || !page) return null;
  const title = typedTitle ?? page.title;
  const code = codeOf(language);
  const languageProblem = translationLanguageProblem(st, page, code);
  const suggested = languageProblem ? '' : translationAddress(st, page, code);
  const address = route ?? suggested;
  const routeProblem = languageProblem ? null : (translationCopyProblem(st, page, code, address, kept)?.message ?? null);
  const titleProblem = title.trim() ? null : 'A page needs a title.';
  const shownLanguageProblem = (leftLanguage && language.trim()) || tried ? languageProblem : null;
  const hold = projectBlock(snap, 'add a translation', runStatus);
  // The languages the page and its versions have already aren't suggested: each would be refused.
  const have = setLanguageKeys(st, page);
  const name = languageProblem ? null : languageName(code);
  const own = languageName(pageLanguage(st.site, page));
  const source = pageContentLanguage(st.site, page);
  // The title is typed in the new version's language as soon as that is known, so it reads as it will once saved.
  const written = languageProblem ? source : { lang: code, dir: directionIn(st.site, code) };
  // The page's title inside the dialog's own words.
  const quoted = (
    <bdi lang={source.lang} dir={source.dir}>
      {page.title}
    </bdi>
  );
  const add = async () => {
    setTried(true);
    if (busy || hold || languageProblem || routeProblem || titleProblem) return;
    setBusy(true);
    let r: Awaited<ReturnType<typeof applyOps>> = null;
    try {
      r = await applyOps(
        [
          {
            type: 'page.duplicate',
            pageId,
            title: title.trim(),
            ...(draft && !isDraftPage(st, page) ? { draft: true } : {}),
            translation: { language: code, route: normalizeRoute(address) }
          }
        ],
        `Add ${name} version of ${page.title}`,
        undefined,
        snap.revision
      );
    } finally {
      setBusy(false);
    }
    const id = r?.[0]?.pageId as string | undefined;
    if (!id) return;
    close();
    selectPage(id);
    // Ready to translate: the page opens for editing, and its row shows in Pages, clearing a find that would hide it.
    if (getState().mode !== 'edit') setMode('edit');
    const reveal = getState().pageReveal;
    if (reveal?.pageId === id) setState({ pageReveal: { ...reveal, find: true } });
    // A toast is plain text: its English sentence reads left to right, the title inside it in its own order.
    const shown = isolate(page.title, source.dir);
    const said = draft
      ? `Added the ${name} version of ${shown} as a draft. Translate it, then publish it.`
      : `Added the ${name} version of ${shown}. Translate it on the page.`;
    toast(`\u2066${said}\u2069`, 'info');
  };
  const onEnter = (e: React.KeyboardEvent) => e.key === 'Enter' && !isImeComposing(e) && void add();
  return (
    <Modal
      // The dialog's English sentences read left to right in any editor, the title inside each in its own order.
      title={<bdi dir="ltr">Add a translation of “{quoted}”</bdi>}
      describedBy={`add-translation-desc${hold ? ' add-translation-held' : ''}`}
      icon={<Badge icon={<Languages />} />}
      onClose={close}
      busy={busy}
      footer={
        <>
          {hold && <BlockedNote block={hold} id="add-translation-held" live={false} className="foot-blocked" />}
          <BlockedStatus block={hold} lifted="You can add a translation now." />
          <span className="grow" />
          <SafeButton onClick={close} disabled={busy}>
            Cancel
          </SafeButton>
          <button
            className="btn btn-primary"
            data-add-translation-submit
            onClick={() => void add()}
            disabled={busy || !!hold}
            aria-describedby={hold ? 'add-translation-held' : undefined}
          >
            Add translation
          </button>
        </>
      }
    >
      <div className="confirm page-dialog">
        <p id="add-translation-desc" className="confirm-lead">
          <bdi dir="ltr">
            A copy of “{quoted}” ({own}) in another language, linked to it as its translation, so search engines show each visitor theirs.
          </bdi>
        </p>
        <Field
          label="Language"
          error={shownLanguageProblem && <bdi dir="ltr">{isolateTitles(shownLanguageProblem, st)}</bdi>}
          hint={!shownLanguageProblem && name ? name : undefined}
        >
          <input
            className="input"
            autoFocus
            readOnly={busy}
            aria-required="true"
            data-add-translation-language
            list="add-translation-languages"
            value={language}
            placeholder="e.g. Spanish or es"
            onChange={(e) => (setLanguage(e.target.value), setLeftLanguage(false))}
            onBlur={() => setLeftLanguage(true)}
            onKeyDown={onEnter}
          />
        </Field>
        <LanguageSuggestions id="add-translation-languages" exclude={have} />
        <Field label="Title" error={tried ? titleProblem : null}>
          <input
            className="input"
            readOnly={busy}
            aria-required="true"
            data-add-translation-title
            lang={written.lang}
            dir={written.dir}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={onEnter}
          />
        </Field>
        <Field
          label="Address"
          // A reason is an English sentence that may start with an address or a page's title: it reads left to right, so an
          // address inside it never shows reordered, whichever way the editor or the title runs (#5925).
          error={routeProblem && <bdi dir="ltr">{isolateTitles(routeProblem, st)}</bdi>}
          hint={
            !routeProblem && address && normalizeRoute(address) !== address ? (
              <>
                Saved as <bdi dir="ltr">{normalizeRoute(address)}</bdi>
              </>
            ) : undefined
          }
        >
          <input
            className="input"
            readOnly={busy}
            aria-required="true"
            data-add-translation-route
            // Left to right whichever way the editor reads, as the page's Address field (#5925).
            dir="ltr"
            value={address}
            placeholder={languageProblem ? 'Chosen with the language' : undefined}
            onChange={(e) => setRoute(e.target.value)}
            onKeyDown={onEnter}
          />
        </Field>
        {!isDraftPage(st, page) && (
          <div className="page-dialog-option">
            <label>
              <input
                type="checkbox"
                data-add-translation-draft
                checked={draft}
                disabled={busy}
                onChange={(e) => setDraft(e.target.checked)}
              />
              <span>Keep it out of the website until it is translated</span>
            </label>
          </div>
        )}
      </div>
    </Modal>
  );
}
