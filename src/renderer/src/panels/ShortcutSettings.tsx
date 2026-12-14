import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Search } from 'lucide-react';
import { DEFAULT_SHORTCUTS, MAC_SYSTEM_HINT, shortcutConflict, shortcutHint } from '@shared/shortcuts';
import { recordedPress, sendKeyDetail, shortcutLabel } from '../lib/shortcut-keys';
import { matchesSearch, searchShortcuts, shortcutReference, type ShortcutGroup } from '../lib/shortcut-reference';
import { Segmented } from '../components/ui';
import { api, setState } from '../store';
import { InlineRow } from './LocalModelSettings';
import { SettingsGroup, SettingsPage } from './SettingsPage';

/** Bindings to suggest after a refusal, in order: the first that is free here and not the one in use is named. */
const SUGGESTIONS = [DEFAULT_SHORTCUTS.askAi, 'Mod+Shift+L', 'Mod+L', 'Mod+Shift+J'];

const errorText = (e: unknown) =>
  e instanceof Error && e.message ? e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : 'Something went wrong.';

/**
 * Settings → Keyboard shortcuts (#750): Edit with AI's key, recorded from the next key press, or put back to
 * Cmd/Ctrl+J. A press another shortcut has, or the platform keeps, is refused with what has it.
 *
 * The key is a value beside its action, never inside it: the well shows the binding, and while recording it shows
 * the prompt in a dashed well (the focus outline stays the only ring). Change turns into Cancel, which plain Enter
 * or Space presses as any button would. The note keeps the way out in view through a refusal, and what happens is
 * announced, since a changed description is not read again.
 */
export function AskAiShortcut({ binding, save }: { binding: string; save: (askAi: string) => Promise<void> }) {
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changeRef = useRef<HTMLButtonElement>(null);
  // A new node for every message, so the same refusal twice is announced twice.
  const [announced, setAnnounced] = useState({ text: '', n: 0 });
  const setAnnouncement = (text: string) => setAnnounced((a) => ({ text, n: a.n + 1 }));
  const mac = api.platform === 'darwin';
  // While recording, the app's menus take no keys (Cmd/Ctrl+W would close the window rather than be refused here).
  // Handed back when the recording ends, however it ends: a press, Escape, Tab, a click elsewhere, Settings closing.
  useEffect(() => {
    if (!recording) return;
    void api.app.recordShortcut(true);
    return () => void api.app.recordShortcut(false);
  }, [recording]);
  const label = (b: string) => shortcutLabel(shortcutHint(b), api.platform);
  // Every way out of a recording drops the refusal it may be showing: it was about a press that was never kept.
  const stop = (announce = false) => {
    setRecording(false);
    setProblem(null);
    if (announce) setAnnouncement(`Kept ${label(binding)}.`);
  };
  const suggestion = SUGGESTIONS.find((b) => b !== binding && !shortcutConflict(b, api.platform));
  const commit = async (next: string) => {
    setBusy(true);
    try {
      await save(next);
      setProblem(null);
      setAnnouncement(`Edit with AI is now ${label(next)}.`);
    } catch (e) {
      setProblem(errorText(e));
      setAnnouncement(errorText(e));
      // Another setting saved meanwhile may have shown the binding that has now failed: show the one in use again.
      void api.app.getSettings().then(
        (settings) => setState({ settings }),
        () => undefined
      );
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    // Escape held down after it ended a recording repeats here: it must not go on to close Settings.
    if (!recording && e.key === 'Escape' && e.repeat) return e.preventDefault();
    if (!recording || e.nativeEvent.isComposing || e.key === 'Dead' || e.key === 'Process') return;
    // Plain Enter or Space presses the focused Cancel, as on any button.
    if ((e.key === 'Enter' || e.key === ' ') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return;
    const press = recordedPress(
      { key: e.key, code: e.code, meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey },
      api.platform
    );
    // Tab moves on as ever, ending the recording on the way out.
    if (press.kind === 'cancel' && e.key === 'Tab') return stop(true);
    // Every other press is the recording's: none reaches the dialog (Escape would close it), the editor or a menu.
    e.preventDefault();
    e.stopPropagation();
    if (press.kind === 'wait' || e.repeat) return;
    if (press.kind === 'refuse') {
      setProblem(press.problem);
      setAnnouncement(`${press.problem}${suggestion ? ` Try ${label(suggestion)}.` : ''}`);
      return;
    }
    stop();
    if (press.kind === 'cancel') return setAnnouncement(`Kept ${label(binding)}.`);
    if (press.binding === binding) return setAnnouncement(`Kept ${label(binding)}.`);
    void commit(press.binding);
  };
  const current = label(binding);
  const isDefault = binding === DEFAULT_SHORTCUTS.askAi;
  // The rule first, so a first press can be a good one; then the way out, then what macOS keeps before the app sees it.
  const instruction = `Press ${mac ? '⌘' : 'Ctrl'} and a letter or number, with or without ${mac ? '⇧' : 'Shift'}. Esc cancels.${mac ? ` ${MAC_SYSTEM_HINT}` : ''}`;
  return (
    <>
      <InlineRow
        id="settings-ask-ai-key"
        label="Edit with AI"
        hint={recording ? instruction : 'Opens the AI chat from anywhere in the editor, set to edit the selected element.'}
        // A refusal while recording keeps the way on and the way out in the same line.
        error={
          problem &&
          (recording ? `${problem} ${suggestion ? `Try ${label(suggestion)}, or` : 'Press another, or'} Esc to cancel.` : problem)
        }
      >
        <div className="settings-shortcut">
          <kbd id="settings-ask-ai-key-value" className={`settings-shortcut-value${recording ? ' recording' : ''}`}>
            {recording ? 'Press keys…' : current}
          </kbd>
          <button
            ref={changeRef}
            type="button"
            className="btn btn-sm"
            aria-label={recording ? 'Cancel recording the Edit with AI shortcut' : 'Change the Edit with AI shortcut'}
            aria-describedby="settings-ask-ai-key-value settings-ask-ai-key-note"
            // Kept focusable while a press is saved, so the keyboard stays where it was.
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) return;
              if (recording) {
                stop();
                setAnnouncement(`Kept ${current}.`);
              } else {
                setProblem(null);
                setRecording(true);
                setAnnouncement(`Recording. ${instruction}`);
              }
            }}
            onKeyDown={onKeyDown}
            onBlur={() => recording && stop(true)}
          >
            {recording ? 'Cancel' : 'Change'}
          </button>
          {!isDefault && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={recording}
              aria-disabled={busy || undefined}
              onClick={(e) =>
                void (async () => {
                  if (busy) return;
                  const hadFocus = document.activeElement === e.currentTarget;
                  await commit(DEFAULT_SHORTCUTS.askAi);
                  // Reset goes once the default is back: its focus moves to Change rather than falling to the page.
                  if (hadFocus)
                    requestAnimationFrame(
                      () => (document.activeElement === document.body || !document.activeElement) && changeRef.current?.focus()
                    );
                })()
              }
            >
              Reset to {label(DEFAULT_SHORTCUTS.askAi)}
            </button>
          )}
        </div>
      </InlineRow>
      <span className="sr-only" role="status">
        <span key={announced.n}>{announced.text}</span>
      </span>
    </>
  );
}

/**
 * Settings → Keyboard shortcuts: what Enter does while a message is written (`ai.sendOnEnter`). It is a typing habit, so
 * it sits with the keys rather than with any AI provider's settings, as one row beside Edit with AI's, so the reference
 * below stays the first thing the section shows (#5911).
 */
export function SendKeyChoice({ sendOnEnter, save }: { sendOnEnter: boolean; save: (sendOnEnter: boolean) => void }) {
  return (
    <InlineRow
      id="settings-send-key"
      label="Enter in an AI message"
      hint={sendOnEnter ? 'Sends the message as you press it.' : `Starts a new line. ${sendKeyDetail(api.platform)}.`}
    >
      <Segmented<'send' | 'newline'>
        radio
        labelledBy="settings-send-key-label"
        describedBy="settings-send-key-note"
        value={sendOnEnter ? 'send' : 'newline'}
        onChange={(v) => save(v === 'send')}
        options={[
          { value: 'send', label: 'Send' },
          { value: 'newline', label: 'New line' }
        ]}
      />
    </InlineRow>
  );
}

/** The search Settings focuses when opened for the reference (Cmd/Ctrl+/, Help › Keyboard Shortcuts, the command menu). */
export const SHORTCUT_SEARCH = 'settings-shortcut-search';

/**
 * Settings → Keyboard shortcuts (#2267, #5911): a section of its own, opened at its search so a lookup starts with
 * typing. The two shortcuts that can be changed come first; a search keeps the ones it finds, controls and all, and the
 * reference rows it matches, under the groups that say where each works, with how many it found beside the field.
 * Page Up and Page Down scroll the list from the field, and Escape anywhere in the section clears a search (back in the
 * field) before it closes Settings.
 */
export function ShortcutsSection({
  title,
  lede,
  askAi,
  ai,
  sendOnEnter,
  saveAskAi,
  saveSendOnEnter
}: {
  title: string;
  lede: string;
  askAi: string;
  ai: boolean;
  sendOnEnter: boolean;
  saveAskAi: (askAi: string) => Promise<void>;
  saveSendOnEnter: (sendOnEnter: boolean) => void;
}) {
  const [search, setSearch] = useState('');
  // Edit with AI's key as it was when the search was typed: changing it must not take away the row being changed.
  const [searchedKey, setSearchedKey] = useState(askAi);
  const field = useRef<HTMLInputElement>(null);
  const list = () => field.current?.closest('.settings-page')?.querySelector<HTMLElement>('.settings-panel');
  // A new search reads from the top of what it found, wherever the reference was scrolled to.
  const look = (text: string) => {
    setSearch(text);
    setSearchedKey(askAi);
    const scroller = list();
    if (scroller) scroller.scrollTop = 0;
  };
  const clear = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !search || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    look('');
    field.current?.focus();
  };
  const group = 'Shortcuts you can change';
  const yours = ai
    ? [
        matchesSearch({ action: 'Edit with AI', group, keys: [shortcutLabel(shortcutHint(searchedKey), api.platform)] }, search) && 'ask',
        matchesSearch({ action: 'Enter in an AI message', group, keys: ['↵'], also: 'send new line' }, search) && 'send'
      ].filter(Boolean)
    : [];
  const groups = shortcutReference(api.platform, askAi, ai);
  const found = searchShortcuts(groups, search);
  const rows = found.reduce((n, g) => n + g.rows.length, 0) + yours.length;
  const sets = found.length + (yours.length ? 1 : 0);
  const searching = Boolean(search.trim());
  const said = !searching
    ? ''
    : rows
      ? `${rows} ${rows === 1 ? 'shortcut' : 'shortcuts'} in ${sets} ${sets === 1 ? 'group' : 'groups'}`
      : 'No shortcuts match.';
  return (
    <SettingsPage
      id="shortcuts"
      title={title}
      lede={lede}
      onKeyDown={clear}
      tools={
        <div className="settings-page-tools">
          <input
            ref={field}
            id={SHORTCUT_SEARCH}
            type="search"
            className="input"
            aria-label="Search keyboard shortcuts"
            aria-describedby="settings-shortcut-count"
            placeholder="Search by action or key, such as undo or arrow"
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(e) => look(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'PageDown' && e.key !== 'PageUp') return clear(e);
              const scroller = list();
              if (!scroller) return;
              e.preventDefault();
              scroller.scrollBy({ top: (e.key === 'PageDown' ? 1 : -1) * scroller.clientHeight * 0.85 });
            }}
          />
          <span className={searching && rows ? 'settings-shortcut-count' : 'sr-only'} role="status" id="settings-shortcut-count">
            {said}
          </span>
        </div>
      }
    >
      {yours.length > 0 && (
        <SettingsGroup id="settings-shortcuts-yours" title={group}>
          <div className="settings-group">
            {yours.includes('ask') && <AskAiShortcut binding={askAi} save={saveAskAi} />}
            {yours.includes('send') && <SendKeyChoice sendOnEnter={sendOnEnter} save={saveSendOnEnter} />}
          </div>
        </SettingsGroup>
      )}
      {rows ? (
        found.length > 0 && <ShortcutReference groups={groups} shown={found} />
      ) : (
        // Nothing found is a status, in the card a section's status takes, with what to try instead.
        <div className="settings-card settings-shortcut-none">
          <div className="settings-status settings-status-alone">
            <span className="settings-status-icon" aria-hidden="true">
              <Search />
            </span>
            <div className="settings-status-text">
              <div className="settings-status-title">No shortcut matches “{search.trim()}”.</div>{' '}
              <div className="settings-status-detail">
                Try an action, such as undo, or a key, such as arrow, Esc or {api.platform === 'darwin' ? '⌘' : 'Ctrl'}.
              </div>
            </div>
          </div>
        </div>
      )}
    </SettingsPage>
  );
}

/**
 * Every editor shortcut, read-only (#2267): a table per place it works, under a title that stays in view while any of
 * its rows is, the keys as this platform writes them, with Edit with AI's key as it is set now. `shown` is the part of
 * `groups` a search left; each group keeps the id it has in the whole reference. The list is a Tab stop of its own,
 * after the shortcuts that can be changed, since nothing in it takes focus: from there the arrow keys and Space scroll it.
 */
export function ShortcutReference({ groups, shown = groups }: { groups: ShortcutGroup[]; shown?: ShortcutGroup[] }) {
  return (
    <div className="settings-shortcut-reference" role="region" aria-label="Shortcut list" tabIndex={0}>
      {shown.map((g) => {
        const id = `settings-shortcut-group-${groups.findIndex((all) => all.title === g.title)}`;
        return (
          <SettingsGroup key={g.title} id={id} title={g.title}>
            <table className="settings-shortcut-table" aria-labelledby={id}>
              <thead className="sr-only">
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col">Keys</th>
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.action}>
                    <th scope="row">{r.action}</th>
                    <td>
                      {r.keys.map((k, i) => (
                        <span key={k}>
                          {i > 0 && <span className="settings-shortcut-join">{r.join === 'then' ? ' then ' : ' or '}</span>}
                          <kbd className="settings-shortcut-key">{k}</kbd>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </SettingsGroup>
        );
      })}
    </div>
  );
}
