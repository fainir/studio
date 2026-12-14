import { Fragment, useMemo, type MouseEvent, type ReactNode } from 'react';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { parseHelpRef } from '@shared/help-docs/ref';
import { externalLink } from '@shared/links';
import { Tooltip } from '../components/Tooltip';
import { confirmOpenExternal } from '../lib/open-external';

/** What a Markdown node holds, as far as the reader looks (the parser's own, read loosely as article.ts does). */
interface Node {
  type: string;
  value?: string;
  depth?: number;
  ordered?: boolean | null;
  start?: number | null;
  spread?: boolean | null;
  url?: string;
  children?: Node[];
}

/** The question an outside link asks before it opens, which goes with the reader. */
export const HELP_LINK_QUESTION = 'help-link';

/** Opens a Help reference, from the link that was followed. */
export type OpenHelp = (ref: string, from: HTMLElement) => void;

/**
 * A link's behaviour: it never navigates the window, however it is pressed, and can't be dragged out (dropped on a
 * browser, it would open there with nothing asked).
 */
const linkProps = (run: (e: MouseEvent<HTMLAnchorElement>) => void) => ({
  draggable: false,
  onDragStart: (e: { preventDefault(): void }) => e.preventDefault(),
  onClick: (e: MouseEvent<HTMLAnchorElement>) => (e.preventDefault(), run(e)),
  onAuxClick: (e: MouseEvent<HTMLAnchorElement>) => e.button === 1 && (e.preventDefault(), run(e))
});

/** A link to another place in Help, read in this same reader. `data-help-link` is how Back finds it again. */
export function HelpLink({
  to,
  onOpen,
  children,
  ...words
}: {
  to: string;
  onOpen: OpenHelp;
  children: ReactNode;
  lang?: string;
  dir?: string;
  'aria-describedby'?: string;
}) {
  return (
    <a {...words} className="help-link" data-help-link={to} href={`help:${to}`} {...linkProps((e) => onOpen(to, e.currentTarget))}>
      {children}
    </a>
  );
}

/** A web page or an email address: where it goes shows on hover, and it opens once that has been confirmed. */
function OutsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Tooltip label={href}>
      <a
        className="help-link"
        href={href}
        {...linkProps(() => {
          const link = externalLink(href);
          if (link) confirmOpenExternal(link, HELP_LINK_QUESTION);
        })}
      >
        {children}
      </a>
    </Tooltip>
  );
}

/**
 * A Help section's Markdown as plain React elements: exactly what an article may use (documentation/README.md), read by
 * the parser that checked it when Help was built. Nothing is ever put on the page as HTML. A node of any other kind is
 * left out, and a link that goes nowhere Help allows is only its words.
 */
export function HelpMarkdown({ source, onOpen }: { source: string; onOpen: OpenHelp }) {
  const all = (nodes: Node[] | undefined): ReactNode => (nodes ?? []).map((n, i) => <Fragment key={i}>{draw(n)}</Fragment>);
  const draw = (n: Node): ReactNode => {
    switch (n.type) {
      case 'text':
        return n.value;
      case 'paragraph':
        return <p>{all(n.children)}</p>;
      case 'heading': {
        // Under the article's title (h3) and the section's heading (h4).
        const level = Math.max(n.depth ?? 3, 3) + 2;
        const Heading = level === 5 ? 'h5' : 'h6';
        return <Heading aria-level={level > 6 ? level : undefined}>{all(n.children)}</Heading>;
      }
      case 'strong':
        return <strong>{all(n.children)}</strong>;
      case 'emphasis':
        return <em>{all(n.children)}</em>;
      case 'inlineCode':
        // A file name or address reads left to right inside Arabic.
        return <code dir="ltr">{n.value}</code>;
      case 'code':
        return (
          // Focusable, so a line too long for the reader can be scrolled from the keyboard.
          <pre dir="ltr" tabIndex={0}>
            <code>{n.value}</code>
          </pre>
        );
      case 'break':
        return <br />;
      case 'thematicBreak':
        return <hr />;
      case 'blockquote':
        return <blockquote>{all(n.children)}</blockquote>;
      case 'list': {
        // As CommonMark has it, a list with no blank lines between its items sets their text without paragraphs.
        const loose = !!n.spread || (n.children ?? []).some((item) => item.spread);
        const items = (n.children ?? []).map((item, i) => (
          <li key={i}>
            {(item.children ?? []).map((c, j) => (
              <Fragment key={j}>{!loose && c.type === 'paragraph' ? all(c.children) : draw(c)}</Fragment>
            ))}
          </li>
        ));
        return n.ordered ? <ol start={n.start ?? undefined}>{items}</ol> : <ul>{items}</ul>;
      }
      case 'link': {
        const url = n.url ?? '';
        const ref = /^help:/i.test(url) ? url.slice('help:'.length) : null;
        if (ref !== null)
          return parseHelpRef(ref) ? (
            <HelpLink to={ref} onOpen={onOpen}>
              {all(n.children)}
            </HelpLink>
          ) : (
            all(n.children)
          );
        const outside = externalLink(url);
        return outside && outside.kind !== 'phone' ? <OutsideLink href={outside.href}>{all(n.children)}</OutsideLink> : all(n.children);
      }
      default:
        return null;
    }
  };
  const blocks = useMemo(() => (fromMarkdown(source) as Node).children, [source]);
  return <>{all(blocks)}</>;
}
