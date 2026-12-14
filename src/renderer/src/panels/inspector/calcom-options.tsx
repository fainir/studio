import { CALCOM_LAYOUTS, CALCOM_THEMES, calcomLink, withCalcomSetting, type CalcomSetting } from '@shared/embed';
import { useRef } from 'react';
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
  // The address last asked for while its save is on its way, with those it was built through: a second change builds on
  // it, so a theme chosen and then a switch pressed are both kept. An address from elsewhere is built on as it is.
  const saving = useRef<{ url: string; through: string[]; count: number } | null>(null);
  const src = calcomLink(url);
  if (!src) return null;
  const at = new URL(src);
  const value = (key: CalcomSetting) => at.searchParams.get(key) ?? '';
  const save = async (key: CalcomSetting, next: string) => {
    const pending = saving.current?.through.includes(src) ? saving.current : null;
    const changed = withCalcomSetting(pending?.url ?? src, key, next);
    const flight = { url: changed, through: [...(pending?.through ?? [src]), changed], count: (saving.current?.count ?? 0) + 1 };
    saving.current = flight;
    try {
      return await onChange(changed);
    } finally {
      if (saving.current && --saving.current.count === 0) saving.current = null;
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
