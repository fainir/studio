/**
 * The addresses Polylang gives a translated WordPress site's items (#6172), rebuilt from its database as Polylang's own
 * link filters build them, so a dump of a translated site imports as its export does: a French page at `/fr/visiter/`,
 * the French translation of the front page at `/fr/`. An export holds each address as Polylang gave it; a database
 * holds only the settings and the language each item is filed under (its `language` term, by the language's slug), and
 * its translation group (`post_translations`), which names the front page's translations.
 */
import { phpUnserialize } from './siteorigin';

/** What Polylang's `polylang` option says of the site's addresses: only what they are made from. */
interface PolylangSettings {
  /** Where an address says its language (`force_lang`): 0 nowhere (from its content), 1 a folder, 2 a subdomain, 3 a domain of its own. */
  mode: 0 | 1 | 2 | 3;
  /** The folder is the language's slug alone (`/fr/`), not under `/language/`. */
  rewrite: boolean;
  /** The default language's addresses name no language. */
  hideDefault: boolean;
  /** A translated front page is at its language's home (`/fr/`), never its own page's address, wherever the language is said. */
  redirectLang: boolean;
  defaultLang: string;
  /** Each language's own domain (mode 3), by its slug. */
  domains: ReadonlyMap<string, string>;
  /** The kinds of item Polylang translates: posts, pages and reusable blocks, the custom types it is set to, attachments when media are. */
  translated: ReadonlySet<string>;
}

/** A language's slug as Polylang makes one (`sanitize_title` of a code: `fr`, `pt-br`, `zh_cn`). */
export const LANGUAGE_SLUG = /^[a-z0-9_-]{1,64}$/;

/** PHP's truthiness, as Polylang reads a setting it stored as `1`, `true` or `"1"`. */
const on = (v: unknown) => v === true || v === 1 || v === '1';

/** The site's Polylang settings from its `polylang` option (PHP's serialized form); null when they can't be read. */
function polylangSettings(value: string): PolylangSettings | null {
  const o = phpUnserialize(value);
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  // A whole number as PHP stores one, never anything else coerced to one.
  const force = o.force_lang ?? 1;
  const mode = typeof force === 'number' ? force : typeof force === 'string' && /^\d$/.test(force.trim()) ? Number(force) : NaN;
  const defaultLang = typeof o.default_lang === 'string' ? o.default_lang.trim() : '';
  if (![0, 1, 2, 3].includes(mode) || !LANGUAGE_SLUG.test(defaultLang)) return null;
  const list = (v: unknown) => (v && typeof v === 'object' ? Object.values(v).filter((t): t is string => typeof t === 'string') : []);
  const domains = new Map<string, string>();
  if (o.domains && typeof o.domains === 'object')
    for (const [slug, url] of Object.entries(o.domains)) if (typeof url === 'string' && url.trim()) domains.set(slug, url.trim());
  return {
    mode: mode as PolylangSettings['mode'],
    rewrite: on(o.rewrite ?? 1),
    hideDefault: on(o.hide_default ?? 1),
    redirectLang: on(o.redirect_lang ?? 0),
    defaultLang,
    domains,
    translated: new Set(['post', 'page', 'wp_block', ...list(o.post_types), ...(on(o.media_support) ? ['attachment'] : [])])
  };
}

/** `trailingslashit`. */
const slashed = (s: string) => `${s.replace(/\/+$/, '')}/`;

/** A URL's host name as Polylang compares one (`wp_parse_url`'s `PHP_URL_HOST`, without its port): empty when it has none. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What reading the site's languages gives the addresses it builds (Permalinks): its languages when its settings can be
 * read, and a note when some of its translations' addresses can't be worked out.
 */
export interface SiteLanguages {
  languages?: Languages;
  note?: string;
}

/** The note the review shows for a site some of whose translations' addresses could not be worked out. */
export const LANGUAGES_NOTE =
  'This site’s translations were made with Polylang, but where each language’s addresses start could not be worked out from its database, so the old addresses of those pages and posts are left out rather than guessed. Confirm those addresses and add their redirects after importing, or import a WordPress export of the site instead.';

/**
 * The languages of a site read from its database: the site at `home`, its permalink `structure`, its `polylang` option
 * (`option`, empty when it has none), whether Polylang is active, the slugs of its languages (`slugs`) and each item's
 * (`languageOf`). The front page's translations are `fronts`: each page's ID with the language it is the front page of.
 * `strange` says some item is filed under a language whose slug can't name an address. Nothing comes of a site without
 * Polylang active, one none of whose items has a language, or one with plain addresses, which Polylang marks with a
 * query an import never keeps; a note comes of one whose settings can't be read, or with a strange language.
 */
export function siteLanguages(input: {
  home: string;
  structure: string;
  option: string;
  active: boolean;
  /** The slugs of the languages items are filed under. */
  used: ReadonlySet<string>;
  strange: boolean;
  slugs: readonly string[];
  languageOf: (id: string) => string | undefined;
  fronts: ReadonlyMap<string, string>;
}): SiteLanguages {
  if (!input.active || !(input.used.size || input.strange) || !input.structure) return {};
  const settings = input.option ? polylangSettings(input.option) : null;
  if (!settings) return { note: LANGUAGES_NOTE };
  const notes = [...(input.strange ? [LANGUAGES_NOTE] : []), ...(elsewhere(settings, input.home, input.used) ? [HOSTS_NOTE] : [])];
  return {
    languages: new Languages(input.home, input.structure, settings, input.slugs, input.languageOf, input.fronts),
    ...(notes.length ? { note: notes.join(' ') } : {})
  };
}

/** The note the review shows for a site some of whose translations were at addresses on other hosts (subdomains or domains of their own). */
export const HOSTS_NOTE =
  'Some of this site’s translations were at their languages’ own subdomains or domains, so their old addresses can’t be kept or sent on from this website. Set up redirects for those addresses where those domains are hosted.';

/** Whether a language in `used` has its addresses on a host other than the site's own (a subdomain, or a domain of its own). */
function elsewhere(settings: PolylangSettings, home: string, used: ReadonlySet<string>): boolean {
  const { mode, hideDefault, defaultLang, domains } = settings;
  const own = hostOf(home);
  return [...used].some((lang) =>
    mode === 2
      ? !(hideDefault && lang === defaultLang)
      : mode === 3
        ? !!hostOf(domains.get(lang) ?? '') && hostOf(domains.get(lang)!) !== own
        : false
  );
}

/** Polylang's links model for a site whose addresses have a structure (`PLL_Links_Directory`, `_Subdomain` and `_Domain`). */
export class Languages {
  /** `index.php/` for addresses through index.php, which a language's folder comes after. */
  private readonly root: string;
  private readonly slash: boolean;
  /** The slugs an address can name its language by: every language's, but the default's when its addresses name none. */
  private readonly named: readonly string[];

  constructor(
    private readonly home: string,
    structure: string,
    private readonly settings: PolylangSettings,
    slugs: readonly string[],
    private readonly languageOf: (id: string) => string | undefined,
    /** The language each translated front page is the front page of, by its ID. */
    private readonly fronts: ReadonlyMap<string, string>
  ) {
    this.root = /^\/*index\.php/.test(structure) ? 'index.php/' : '';
    this.slash = structure.endsWith('/');
    this.named = slugs.filter((slug) => LANGUAGE_SLUG.test(slug) && !(settings.hideDefault && slug === settings.defaultLang));
  }

  /**
   * The address `link` of item `id` of kind `type` in its language (`post_link`, `_get_page_link`, `post_type_link`),
   * as Polylang's link filters give it when the language is said in the address: unchanged for a kind it doesn't translate.
   */
  translate(id: string, type: string, link: string): string {
    return this.settings.mode && this.settings.translated.has(type) ? this.switched(link, this.languageOf(id)) : link;
  }

  /** The address `link` of attachment `id`, attached to nothing, in its language (`attachment_link`), whether or not media are translated. */
  attachment(id: string, link: string): string {
    return this.settings.mode ? this.switched(link, this.languageOf(id)) : link;
  }

  /**
   * The address of page `id` when it is the front page of its language (`PLL_Static_Pages::page_link`): its language's
   * home, or the page's own address in its language's folder when the site doesn't put it at its home. Undefined for any other.
   */
  front(id: string, pageUri: string): string | undefined {
    const lang = this.fronts.get(id);
    if (!lang) return undefined;
    const { mode, redirectLang, hideDefault, defaultLang } = this.settings;
    // `set_language_home_url`: a domain's or a subdomain's home always.
    if (mode >= 2 || redirectLang) return this.languageHome(lang);
    // `front_page_url`.
    if (hideDefault && lang === defaultLang) return slashed(this.home);
    const url = `${this.home}/${this.root}${pageUri}`;
    const page = this.slash ? slashed(url) : url.replace(/\/+$/, '');
    return mode ? this.add(page, lang) : page;
  }

  /** `switch_language_in_link`: any language the address names taken out, then `lang`'s put in. */
  private switched(url: string, lang: string | undefined): string {
    const out = this.remove(url);
    return lang ? this.add(out, lang) : out;
  }

  /** `remove_language_from_link`. */
  private remove(url: string): string {
    const { mode, rewrite, domains } = this.settings;
    if (mode === 3) {
      const hosts = [...domains.values()].map(hostOf).filter(Boolean);
      const home = hostOf(this.home);
      return hosts.length && home ? url.replace(new RegExp(`://(${hosts.map(escaped).join('|')})($|/.*)`, 's'), `://${home}$2`) : url;
    }
    if (!this.named.length) return url;
    const langs = this.named.map(escaped).join('|');
    if (mode === 2) {
      const www = this.home.includes('://www.') ? '://www.' : '://';
      return url.replace(new RegExp(`://(${langs})\\.`, 'g'), www);
    }
    const root = this.rootOf();
    return url.replace(new RegExp(`${escaped(root)}${rewrite ? '' : 'language/'}(${langs})(([?#])|(/|$))`, 'g'), `${root}$3`);
  }

  /** `add_language_to_link`. */
  private add(url: string, lang: string): string {
    const { mode, rewrite, hideDefault, defaultLang, domains } = this.settings;
    if (mode === 3) {
      // The site's host swapped for the language's domain's, the rest as it was.
      const host = hostOf(domains.get(lang) ?? '');
      const home = hostOf(this.home);
      return host && home ? url.replace(new RegExp(`://(${escaped(home)})($|/.*)`, 's'), `://${host}$2`) : url;
    }
    if (hideDefault && lang === defaultLang) return url;
    if (mode === 2) {
      if (url.includes(`://${lang}.`)) return url;
      const www = this.home.includes('://www.') ? '://www.' : '://';
      return url.split(www).join(`://${lang}.`);
    }
    // A folder after the site's own address, once.
    const root = this.rootOf();
    const folder = `${rewrite ? '' : 'language/'}${lang}/`;
    const at = url.indexOf(root);
    return at < 0 || url.includes(root + folder) ? url : url.slice(0, at) + root + folder + url.slice(at + root.length);
  }

  /** The site's own address without its scheme, and index.php after it when its addresses go through it: what a folder comes after. */
  private rootOf(): string {
    return `${this.home.replace(/^https?:/i, '')}/${this.root}`;
  }

  /** `home_url` in language `lang`. */
  private languageHome(lang: string): string {
    const { mode, rewrite, hideDefault, defaultLang, domains } = this.settings;
    if (mode === 3) return slashed(domains.get(lang) ?? this.home);
    if (mode === 2) return this.add(slashed(this.home), lang);
    if (hideDefault && lang === defaultLang) return slashed(this.home);
    return slashed(`${this.home}/${this.root}${rewrite ? '' : 'language/'}${lang}`);
  }
}

/**
 * Whether Polylang is active on the site, as its own plugin or as Polylang Pro: among its own active plugins, or among
 * those its network activates for every site (`active_sitewide_plugins`).
 */
export const polylangActive = (plugins: readonly string[]) => plugins.some((p) => /^polylang(-pro)?\//.test(p.trim()));
