/**
 * The booking services an embed recognises (#5743): a scheduler's page framed in an Embed block. A recognised booking
 * calendar gets its own placement defaults in the inspector (a fixed height tall enough for a month and its times, and
 * a title suggestion that says what it is), and on a site that asks visitors for consent it waits for their yes before
 * it loads, as a widget's scripts do (generator/embed.ts).
 *
 * Each service is named by the sites its pages are served from, exactly as a person reads them (without "www."): an
 * alias is one more entry, never a pattern. The editor's reader (shared/embed.ts) and the site's copy of it
 * (generator/embed.ts embedJs) read this one list, so the two always agree on which addresses are bookings.
 *
 * A service's own address rules (a page that must be rewritten into its embed, options it takes) are its own change
 * beside its entry here, made in both readers as Spotify's is.
 */

/** One booking service an embed recognises. */
export interface BookingPreset {
  /** A stable name for the service, as the readers report it (EmbedSource.booking). */
  id: string;
  /** What the service is called, as a person reads it. */
  name: string;
  /** The sites its booking pages are served from, as a person reads them ("cal.com"): each exactly, never a subdomain of one. */
  hosts: readonly string[];
  /** The frame's height in pixels for its calendar, in place of an aspect ratio that crops it. */
  height: number;
  /** A title that says what the frame is, suggested where it has none. */
  title: string;
}

/** The booking services embeds recognise. */
export const BOOKING_PRESETS: readonly BookingPreset[] = [
  // Its addresses have rules of their own (shared/embed.ts calendlyAddress).
  { id: 'calendly', name: 'Calendly', hosts: ['calendly.com'], height: 700, title: 'Book a meeting' },
  // Its addresses have rules of their own (shared/embed.ts calcomAddress): a link on cal.com is stored as app.cal.com's,
  // the site its frame loads from, so that is the one site it loads from.
  { id: 'calcom', name: 'Cal.com', hosts: ['app.cal.com'], height: 700, title: 'Book a meeting' }
];
