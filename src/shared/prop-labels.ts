/**
 * Property labels authors can tell apart (#5899). A placement's Content lists a component's properties by label, and
 * the menu that shows a property in a design offers them by label, so two properties that read the same there can't be
 * told apart: one of them changes something else. Labels read the same when they match ignoring case and spacing.
 */

/** A label as two labels are compared: "Heading", " heading " and "HEADING" read the same. */
export const propLabelKey = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The property (its name in the design) whose label `label` reads the same as, other than `except` (the property
 * being renamed or rewritten). Null when the label is free, or empty.
 */
export function propLabelClash(properties: Record<string, { label: string }>, label: string, except?: string): string | null {
  const key = propLabelKey(label);
  if (!key) return null;
  for (const [prop, schema] of Object.entries(properties))
    if (prop !== except && typeof schema?.label === 'string' && propLabelKey(schema.label) === key) return prop;
  return null;
}

/** `base`, or the first of "base 2", "base 3"… that reads differently from every property's label but `except`'s. */
export function freePropLabel(properties: Record<string, { label: string }>, base: string, except?: string): string {
  const text = base.trim();
  if (!propLabelClash(properties, text, except)) return text;
  for (let n = 2; ; n++) if (!propLabelClash(properties, `${text} ${n}`, except)) return `${text} ${n}`;
}
