import type { KeyboardEvent, ReactNode } from 'react';

/**
 * One section of App settings (#5911): its name and a line on what it holds, pinned above the part that scrolls, so a
 * long section never loses its place and a quiet one still reads as a page. `tools` sit under them (the shortcut
 * search). `onKeyDown` hears keys pressed anywhere in the section. The scroller keeps the `.settings-panel` class every section's content is written against.
 */
export function SettingsPage({
  id,
  title,
  lede,
  tools,
  onKeyDown,
  children
}: {
  id: string;
  title: string;
  lede: ReactNode;
  tools?: ReactNode;
  onKeyDown?: (e: KeyboardEvent) => void;
  children: ReactNode;
}) {
  const titleId = `settings-${id}-title`;
  return (
    <div className="settings-page-body" onKeyDown={onKeyDown}>
      <div className="settings-page-head">
        <h3 className="settings-page-title" id={titleId}>
          {title}
        </h3>
        <p className="settings-page-lede">{lede}</p>
        {tools}
      </div>
      <div className="settings-panel">{children}</div>
    </div>
  );
}

/**
 * A titled group of settings in a section. Its title stays in view while any of the group is, and gives way to the next
 * group's, so someone partway down a long section can always see which group they are in. The heading is what names it:
 * a plain block rather than a named section, so a long section does not fill the landmark list with a region per group.
 */
export function SettingsGroup({ id, title, children }: { id: string; title: ReactNode; children: ReactNode }) {
  return (
    <div className="settings-section">
      <h4 className="settings-group-title" id={id}>
        {title}
      </h4>
      {children}
    </div>
  );
}
