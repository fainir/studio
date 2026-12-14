import { CALENDLY_COLORS, CALENDLY_FLAGS, calendlyColor, calendlyLink, withCalendlySetting, type CalendlySetting } from '@shared/embed';
import { useState } from 'react';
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
  onCommit
}: {
  label: string;
  value: string;
  onCommit: (hex: string, edit?: PendingEdit) => unknown;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Field label={label} error={problem}>
      <DraftInput
        value={value}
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
  const src = calendlyLink(url);
  if (!src) return null;
  const at = new URL(src);
  const value = (key: CalendlySetting) => at.searchParams.get(key) ?? '';
  const save = (key: CalendlySetting, next: string, edit?: PendingEdit) => onChange(withCalendlySetting(src, key, next), edit);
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
        <ColorSetting key={key} label={COLOR_LABELS[key]} value={value(key)} onCommit={(hex, edit) => save(key, hex, edit)} />
      ))}
      <p className="insp-note muted">Calendly shows your colors only on a paid plan.</p>
    </Section>
  );
}
