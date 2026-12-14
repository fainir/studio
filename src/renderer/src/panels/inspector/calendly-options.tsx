import { CALENDLY_COLORS, CALENDLY_FLAGS, calendlyColor, calendlyLink, withCalendlySetting, type CalendlySetting } from '@shared/embed';
import { useRef, useState } from 'react';
import { DraftInput, Field, SwitchRow } from '../../components/ui';
import type { PendingEdit } from '../../store';
import { Section } from './chrome';

const COLOR_LABELS: Record<(typeof CALENDLY_COLORS)[number], string> = {
  background_color: 'Background color',
  text_color: 'Text color',
  primary_color: 'Button and link color'
};

/** One of the frame's colors, typed as hex. Text that is none stays in the field, with why, until it is one. */
function ColorSetting({
  label,
  value,
  shares,
  onCommit
}: {
  label: string;
  value: string;
  shares: object;
  onCommit: (hex: string, edit?: PendingEdit) => unknown;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Field label={label} error={problem}>
      <DraftInput
        value={value}
        shares={shares}
        code={{}}
        placeholder="Calendly’s own"
        check={(text) => (!text.trim() || calendlyColor(text) ? null : { message: 'Type a color as six hex digits, such as 1a7f64.' })}
        onProblem={(p) => setProblem(p?.message ?? null)}
        onCommit={(text, edit) => onCommit(calendlyColor(text) ?? '', edit)}
      />
    </Field>
  );
}

/**
 * The settings Calendly takes on a scheduling link (#5780), for an Embed block whose address is one. They are written
 * into the address itself, so the editor, the exported site and a link copied from the field all say the same.
 */
export function CalendlyOptions({
  url,
  level,
  onChange
}: {
  url: unknown;
  level: number;
  onChange: (url: string, edit?: PendingEdit) => unknown;
}) {
  // The address last asked for while its save is on its way, with those it was built through: a second change builds on
  // it, so a color typed and then a switch pressed are both kept. An address from elsewhere is built on as it is.
  const saving = useRef<{ url: string; through: string[]; count: number } | null>(null);
  // The colors are one field to the project, the address: a save from one is no one else's change to the next.
  const colors = useRef({});
  const src = calendlyLink(url);
  if (!src) return null;
  const at = new URL(src);
  const value = (key: CalendlySetting) => at.searchParams.get(key) ?? '';
  const save = async (key: CalendlySetting, next: string, edit?: PendingEdit) => {
    const pending = saving.current?.through.includes(src) ? saving.current : null;
    const changed = withCalendlySetting(pending?.url ?? src, key, next);
    const flight = { url: changed, through: [...(pending?.through ?? [src]), changed], count: (saving.current?.count ?? 0) + 1 };
    saving.current = flight;
    try {
      return await onChange(changed, edit);
    } finally {
      if (saving.current && --saving.current.count === 0) saving.current = null;
    }
  };
  // A person's page lists their events: only one event's page has details to leave out.
  const event = at.pathname.split('/').length > 2 || !!value(CALENDLY_FLAGS[0]);
  return (
    <Section title="Calendly" id="calendly" level={level}>
      {event && (
        <SwitchRow
          checked={value('hide_event_type_details') === '1'}
          onChange={(on) => void save('hide_event_type_details', on ? '1' : '')}
          label="Hide event details"
          hint="Leaves out the event’s name, length and description above the calendar."
        />
      )}
      <SwitchRow
        checked={value('hide_gdpr_banner') === '1'}
        onChange={(on) => void save('hide_gdpr_banner', on ? '1' : '')}
        label="Hide Calendly’s cookie banner"
        hint="Visitors then get no cookie notice from Calendly, so make sure your site tells them about its cookies."
      />
      {CALENDLY_COLORS.map((key) => (
        <ColorSetting
          key={key}
          label={COLOR_LABELS[key]}
          value={value(key)}
          shares={colors.current}
          onCommit={(hex, edit) => save(key, hex, edit)}
        />
      ))}
      <p className="insp-note muted">Calendly shows your colors only on a paid plan.</p>
    </Section>
  );
}
