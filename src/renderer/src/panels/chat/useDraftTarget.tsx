import { useLayoutEffect, useRef } from 'react';
import { MousePointerClick } from 'lucide-react';
import type { ChatDraftTarget } from '@shared/api';
import { getState, setState, switchingHere, useStore } from '../../store';
import { selectPage } from '../../lib/actions';
import { canReturnToDraftTarget } from '../../lib/chatTarget';
import { withDraftSettings } from '../../lib/chatDrafts';

/** The canvas can change behind another chat. Never let the first Enter on return edit a different element. */
export function useDraftTarget(id: string | undefined, target: ChatDraftTarget | null, canLeaveView: boolean, focus: () => void) {
  const saved = useStore((s) => id && s.chatDraftSettings[id]?.target);
  const shown = useStore((s) => s.aiOpen && !switchingHere(s));
  const last = useRef<{ id: string; key: string } | null>(null);
  const choice = useRef<HTMLDivElement>(null);
  const remember = () => {
    const s = getState();
    if (!id || !target || s.conversation?.id !== id || switchingHere(s)) return;
    const settings = s.chatDraftSettings[id];
    if (settings?.mode === 'edit' && settings.target?.key !== target.key)
      setState({ chatDraftSettings: withDraftSettings(s.chatDraftSettings, id, { ...settings, target }) });
  };
  useLayoutEffect(() => {
    const before = last.current;
    last.current = shown && id && target ? { id, key: target.key } : null;
    // Picking a new target with this draft still in view is intentional. On opening a chat, the
    // target on the canvas belongs to the chat just left. Keep asking until one is chosen.
    if (shown && target && (!saved || (saved.key !== target.key && before?.id === id && before?.key === saved.key))) remember();
  });

  if (!target || !saved || target.key === saved.key) return null;
  const state = getState().snapshot?.state;
  const back = canLeaveView && state && canReturnToDraftTarget(state, saved);
  return {
    prompt: () => choice.current?.focus(),
    notice: (
      <div className="scope-note draft-target-change" role="group" aria-label="Choose where to apply this draft" tabIndex={-1} ref={choice}>
        <MousePointerClick aria-hidden="true" />
        <div>
          {saved.label === target.label ? (
            <p>
              The target changed. Both are called <strong>{target.label}</strong>.
            </p>
          ) : (
            <p>
              This draft was for <strong>{saved.label}</strong>. Edit now targets <strong>{target.label}</strong>.
            </p>
          )}
          <div className="draft-target-actions">
            {back && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  const s = getState();
                  if (
                    s.conversation?.id !== id ||
                    switchingHere(s) ||
                    !s.snapshot ||
                    !saved.pageId ||
                    !canReturnToDraftTarget(s.snapshot.state, saved)
                  )
                    return;
                  selectPage(saved.pageId, saved.selection ?? null);
                  setState({ chatContextEnabled: { page: true, scope: saved.selection ? 'selection' : 'page' } });
                  focus();
                }}
              >
                Restore original target
              </button>
            )}
            <button
              type="button"
              className="link"
              onClick={() => {
                remember();
                focus();
              }}
            >
              Use current target
            </button>
          </div>
        </div>
      </div>
    )
  };
}
