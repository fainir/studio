import { CALCOM_LAYOUTS, CALCOM_THEMES, calcomLink, withCalcomSetting, type CalcomSetting } from '@shared/embed';
import { useEffect, useReducer, useRef } from 'react';
import { Field, SwitchRow } from '../../components/ui';
import type { PendingEdit } from '../../store';
import { Section } from './chrome';

const THEME_LABELS: Record<(typeof CALCOM_THEMES)[number], string> = {
  auto: 'Match the visitor’s device',
  light: 'Light',
  dark: 'Dark'
};
const LAYOUT_LABELS: Record<(typeof CALCOM_LAYOUTS)[number], string> = {
  month_view: 'Month',
  week_view: 'Week',
  column_view: 'Column'
};

/**
 * The settings Cal.com's embed takes (#5782), for an Embed block whose address is a Cal.com booking link: its theme,
 * its layout and whether the event's details show. They are written into the address itself, so the editor, the
 * exported site and a link copied from the field all say the same.
 */
export function CalcomOptions({
  url,
  level,
  onChange
}: {
  url: unknown;
  level: number;
  onChange: (url: string, edit?: PendingEdit) => unknown;
}) {
  // The address last asked for, with those it was built through, until every save is answered and the project's copy
  // has it: the controls show it, and a second change builds on it, so a theme chosen and then a switch pressed are both
  // kept, and a switch pressed twice turns back off. While saves are on their way, the project's copy may pass through
  // an earlier one, even one that reads the same, and is no reason to let it go. A save that fails lets it go, and so
  // does an address from elsewhere, which is shown as it is.
  const saving = useRef<{ url: string; through: string[] } | null>(null);
  const unanswered = useRef(0);
  const stored = useRef<string | null>(null);
  const [, shown] = useReducer((n: number) => n + 1, 0);
  const src = calcomLink(url);
  stored.current = src;
  const settle = () => {
    const at = saving.current;
    if (at && (!src || !at.through.includes(src) || (at.url === src && !unanswered.current))) saving.current = null;
  };
  useEffect(settle, [src]);
  if (!src) return null;
  const pending = saving.current?.through.includes(src) ? saving.current : null;
  const at = new URL(pending?.url ?? src);
  const value = (key: CalcomSetting) => at.searchParams.get(key) ?? '';
  const save = async (key: CalcomSetting, next: string) => {
    const building = saving.current?.through.includes(src) ? saving.current : null;
    const from = building?.url ?? src;
    const changed = withCalcomSetting(from, key, next);
    if (changed === from) return;
    const flight = { url: changed, through: [...(building?.through ?? [src]), changed] };
    saving.current = flight;
    unanswered.current++;
    shown();
    let saved = false;
    try {
      const result = await onChange(changed);
      saved = result !== null && result !== false;
      return result;
    } finally {
      unanswered.current--;
      if (!saved && saving.current === flight) saving.current = null;
      else if (saving.current?.url === stored.current && !unanswered.current) saving.current = null;
      shown();
    }
  };
  // A person's or a team's page lists their events: only one event's page has details to leave out.
  const parts = at.pathname.split('/').filter(Boolean);
  const event = parts.length - (parts[0] === 'team' ? 1 : 0) > 1 || !!value('hideEventTypeDetails');
  return (
    <Section title="Cal.com" id="calcom" level={level}>
      <Field label="Theme">
        <select className="select" value={value('theme')} onChange={(e) => void save('theme', e.target.value)}>
          <option value="">Cal.com’s own</option>
          {CALCOM_THEMES.map((theme) => (
            <option key={theme} value={theme}>
              {THEME_LABELS[theme]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Layout">
        <select className="select" value={value('layout')} onChange={(e) => void save('layout', e.target.value)}>
          <option value="">Cal.com’s own</option>
          {CALCOM_LAYOUTS.map((layout) => (
            <option key={layout} value={layout}>
              {LAYOUT_LABELS[layout]}
            </option>
          ))}
        </select>
      </Field>
      {event && (
        <SwitchRow
          checked={value('hideEventTypeDetails') === 'true'}
          onChange={(on) => void save('hideEventTypeDetails', on ? 'true' : '')}
          label="Hide event details"
          hint="Leaves out the event’s name, length and description beside the calendar."
        />
      )}
    </Section>
  );
}
