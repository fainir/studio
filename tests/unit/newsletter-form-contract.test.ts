/**
 * Newsletter providers for the Signup form (#5767): the contract each provider registers with (its settings and how
 * they read, how its form sends, where to, under which names and with which hidden inputs, and whether the page can
 * tell it took a sign-up), what offers one (the Signup form, never a contact form), the checks that say why a form
 * can't send with one, and the protections that keep a live session's guest or a collection's entry from changing
 * where its sign-ups go. Two fixture providers stand in for the app's own, which have tests of their own: one whose form the browser
 * posts (`native-post`), and one whose own hosted form takes the sign-up (`provider-form`).
 */
import { describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ComponentDefinition, EnumProp, InstanceNode, OwnerRef, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { getTheme } from '@catalogue/index';
import {
  BUILTIN_IMPORT,
  BUILTIN_SERVICE_SOURCE,
  BUILTIN_SITE_KEY_SOURCE,
  BUILTIN_SPEC_SOURCE,
  FORM_DESTINATIONS,
  FORM_PROVIDERS,
  NEWSLETTER_FORM_IMPORT,
  NEWSLETTER_IMPORT,
  NEWSLETTER_NOTES,
  NEWSLETTER_PROVIDERS,
  NEWSLETTER_WORDS,
  formConnected,
  formConnectionProblem,
  formDestinations,
  formProviders,
  formServiceSetup,
  formUnsendable,
  isSignupForm,
  newsletterFieldNames,
  newsletterProvidersOf,
  newsletterRegistry,
  newsletterSubmission,
  readsFormServices,
  turnstileOn,
  turnstileProblem,
  type NewsletterProvider,
  type PostingNewsletterProvider,
  type ProviderFormNewsletterProvider
} from '@shared/form-contract';
import { FORM_ROUTING_PROPS, formDestinationLookup, formDestinationProps, formRoutingProps } from '@engine/form-destinations';
import { guestDestinationChange } from '@engine/guest-edits';
import { formRoutingChanges, formRoutingPrompt } from '@engine/form-routing';
import { collectionSourceProblems } from '@engine/collection-sources';
import { footerNewsletter, footerNewsletterOps } from '@shared/footer-newsletter';
import { applyOperations } from '@pipeline/apply';
import { formConnectionDiagnostic, websiteFormProblems } from '@pipeline/validate';

/** A provider whose form the browser posts, as Buttondown's or Mailchimp's is: by a username, or its pasted address. */
const POSTAL: PostingNewsletterProvider = {
  id: 'postal',
  label: 'Postal',
  setup: 'Paste your Postal username, or the address of your Postal sign-up form.',
  links: [{ name: 'Postal', url: 'https://postal.example' }],
  hosts: ['postal.example'],
  mode: 'native-post',
  settings: [
    {
      prop: 'postalUsername',
      label: 'Postal username',
      missing: 'Add your Postal username.',
      invalid: 'Use your Postal username: letters, digits and dashes.',
      read: (text) => /^(?:https:\/\/postal\.example\/subscribe\/)?([a-z0-9-]+)\/?$/i.exec(text)?.[1]?.toLowerCase()
    },
    {
      prop: 'postalTag',
      label: 'Postal tag',
      optional: true,
      missing: 'Add a tag.',
      invalid: 'A tag is one word.',
      read: (text) => (/^\w+$/.test(text) ? text : undefined)
    }
  ],
  action: (v) => `https://postal.example/subscribe/${v.postalUsername}`,
  fields: { email: 'EMAIL', name: 'FNAME' },
  hidden: (v) => ({ embed: '1', [`b_${v.postalUsername}`]: '', ...(v.postalTag ? { tag: v.postalTag } : {}) }),
  confirmsDelivery: false
};

/** A provider whose own hosted form takes the sign-up, as Beehiiv's can: by the form's address, whatever its host says. */
const KIOSK: ProviderFormNewsletterProvider = {
  id: 'kiosk',
  label: 'Kiosk',
  setup: 'Paste the address of your Kiosk sign-up page.',
  links: [{ name: 'Kiosk', url: 'https://kiosk.example' }],
  hosts: ['*.kiosk.example'],
  mode: 'provider-form',
  settings: [
    {
      prop: 'kioskPage',
      label: 'Kiosk sign-up page',
      missing: 'Add the address of your Kiosk sign-up page.',
      invalid: 'Use the full https:// address Kiosk shows for your sign-up page.',
      // Any https address reads: the contract, not the provider, refuses one on another host.
      read: (text) => (/^https:\/\/\S+$/.test(text) ? text : undefined)
    }
  ],
  form: (v) => ({ kind: 'hosted', url: v.kioskPage }),
  confirmsDelivery: false
};

const FIXTURES = newsletterRegistry([POSTAL, KIOSK]);

/** A provider the page sends to itself and whose answer it reads: the one kind that can confirm a sign-up. */
const COURIER: PostingNewsletterProvider = {
  id: 'courier',
  label: 'Courier',
  setup: 'Paste your Courier list ID.',
  links: [],
  hosts: ['api.courier.example'],
  mode: 'fetch',
  settings: [{ ...POSTAL.settings[0], prop: 'courierList', label: 'Courier list' }],
  // Written without its slashes, as an adapter might: on the page that would be a path of the site itself.
  action: (v) => `https:api.courier.example/lists/${v.courierList}`,
  fields: { email: 'email' },
  confirmsDelivery: true
};
/** A provider-owned embed whose setting takes any text, so only the contract stands between it and another site. */
const LOOSE: ProviderFormNewsletterProvider = {
  id: 'loose',
  label: 'Loose',
  setup: 'Paste the embed address.',
  links: [],
  hosts: ['loose.example'],
  mode: 'provider-form',
  settings: [{ ...KIOSK.settings[0], prop: 'looseEmbed', label: 'Embed address', read: (text) => text }],
  form: (v) => ({ kind: 'embed', url: v.looseEmbed, data: { list: 'main' } }),
  confirmsDelivery: false
};
const EDGES = newsletterRegistry([COURIER, LOOSE]);
const STATIC = {};
const theme = getTheme('foundation');
const SIGNUP = theme.components.find((c) => c.componentId === 'block.signup')!;
const CONTACT = theme.components.find((c) => c.componentId === 'contact.form')!;

/**
 * A definition whose Form service menu lists `providers`, which has each of their settings, and whose code imports the
 * newsletter runtime and its component for a provider's own form.
 */
function offering(def: ComponentDefinition, providers: readonly NewsletterProvider[] = FIXTURES.providers): ComponentDefinition {
  const menu = def.properties.provider as EnumProp;
  return {
    ...def,
    source: `${NEWSLETTER_IMPORT}\n${NEWSLETTER_FORM_IMPORT}\n${def.source ?? ''}`,
    properties: {
      ...def.properties,
      provider: { ...menu, options: [...menu.options, ...providers.map((p) => ({ value: p.id, label: p.label }))] },
      ...Object.fromEntries(
        providers.flatMap((p) => p.settings.map((s) => [s.prop, { type: 'string' as const, label: s.label, default: '' }]))
      )
    }
  };
}

const signup = offering(SIGNUP);
const problem = (props: Record<string, unknown>, def = signup) => formConnectionProblem(def, props, STATIC, FIXTURES);
const connected = (props: Record<string, unknown>, def = signup) => formConnected(def, props, STATIC, FIXTURES);
const submission = (props: Record<string, unknown>, def = signup) => newsletterSubmission(def, props, FIXTURES);
const EMAIL_ONLY = [{ id: 'item-1', label: 'Email', name: 'email', type: 'email', required: true }];
const NAMED = [{ id: 'item-0', label: 'Name', name: 'name', type: 'text' }, ...EMAIL_ONLY];

describe('the newsletter provider contract', () => {
  it('checks each provider once, refusing one no form could offer or whose settings another could be mistaken for', () => {
    const wrong = (patch: Partial<PostingNewsletterProvider>) => () => newsletterRegistry([{ ...POSTAL, ...patch } as NewsletterProvider]);
    expect(wrong({ id: 'Postal' })).toThrow(/lowercase letters and digits/);
    expect(wrong({ id: 'netlify' })).toThrow(/another service has the same ID/);
    expect(() => newsletterRegistry([POSTAL, POSTAL])).toThrow(/another service has the same ID/);
    expect(wrong({ mode: 'beacon' as never })).toThrow(/sends in a way the forms don’t know/);
    expect(wrong({ links: [{ name: 'Postal', url: 'http://postal.example' }] })).toThrow(/https:\/\/ address/);
    expect(wrong({ hosts: [] })).toThrow(/host names/);
    expect(wrong({ hosts: ['https://postal.example'] })).toThrow(/host names/);
    expect(wrong({ settings: [] })).toThrow(/needs a setting/);
    // A setting is named for its provider, and never takes one of the form's own properties.
    expect(wrong({ settings: [{ ...POSTAL.settings[0], prop: 'username' }] })).toThrow(/must be named for it, such as postalAddress/);
    expect(() => newsletterRegistry([{ ...POSTAL, id: 'form', settings: [{ ...POSTAL.settings[0], prop: 'formName' }] }])).toThrow(
      /already named “formName”/
    );
    expect(wrong({ settings: [POSTAL.settings[0], POSTAL.settings[0]] })).toThrow(/already named “postalUsername”/);
    // Only a provider the page sends to itself can say it took a sign-up.
    expect(wrong({ confirmsDelivery: true })).toThrow(/only a provider the page sends to itself \(fetch\) can confirm/);
    expect(() => newsletterRegistry([{ ...POSTAL, mode: 'fetch', confirmsDelivery: true }])).not.toThrow();
    expect(wrong({ fields: { email: ' ' } })).toThrow(/names it reads the email address and name under/);
    expect(wrong({ fields: { email: 'EMAIL', name: '' } })).toThrow(/names it reads the email address and name under/);
    expect(wrong({ setup: ' ' })).toThrow(/needs a label and setup words/);
    expect(wrong({ settings: [{ ...POSTAL.settings[0], missing: '' }] })).toThrow(/needs a label and words for when it is missing/);
    // A host is exact, or names its subdomains outright.
    expect(wrong({ hosts: ['*.postal.example'] })).not.toThrow();
    expect(wrong({ hosts: ['*.'] })).toThrow(/host names/);
  });

  it('fixes a provider once checked, so its settings are protected under the names the form reads', () => {
    expect(Object.isFrozen(POSTAL)).toBe(true);
    expect(() => {
      (POSTAL.settings[0] as { prop: string }).prop = 'postalList';
    }).toThrow(TypeError);
    expect(() => (POSTAL.hosts as string[]).push('evil.example')).toThrow(TypeError);
  });

  it('finds each provider by its ID, and lists every setting in order', () => {
    expect(FIXTURES.get('postal')).toBe(POSTAL);
    expect(FIXTURES.get('kiosk')).toBe(KIOSK);
    for (const id of ['endpoint', 'netlify', 'constructor', 42, undefined]) expect(FIXTURES.get(id)).toBeUndefined();
    expect(FIXTURES.props).toEqual(['postalUsername', 'postalTag', 'kioskPage']);
  });

  it('protects by name every setting of every provider the app ships, as it does a form endpoint', () => {
    for (const prop of NEWSLETTER_PROVIDERS.props) {
      expect(FORM_DESTINATIONS).toContain(prop);
      expect(FORM_ROUTING_PROPS).toContain(prop);
    }
    expect(formDestinations(FIXTURES)).toEqual(['endpoint', 'accessKey', 'postalUsername', 'postalTag', 'kioskPage']);
    expect(formRoutingProps(FIXTURES)).toEqual([
      'provider',
      'endpoint',
      'accessKey',
      'formName',
      'postalUsername',
      'postalTag',
      'kioskPage'
    ]);
  });
});

describe('which forms offer a newsletter provider', () => {
  it('lists the providers in the Signup form’s menu, and never in the contact form’s', () => {
    expect(formProviders('contact.form', FIXTURES)).toEqual(FORM_PROVIDERS);
    expect(formProviders('hero.banner', FIXTURES)).toEqual(FORM_PROVIDERS);
    expect(formProviders('block.signup', FIXTURES)).toEqual([...FORM_PROVIDERS, ['postal', 'Postal'], ['kiosk', 'Kiosk']]);
  });

  it('takes one up on the Signup form and a copy of it, where the menu lists it and the form has its settings', () => {
    expect(readsFormServices(signup)).toBe(true);
    expect(newsletterProvidersOf(signup, FIXTURES)).toEqual([POSTAL, KIOSK]);
    const copy = { ...signup, id: 'project.signup', componentId: 'project.signup', provenance: { componentId: 'block.signup' } };
    expect(isSignupForm(copy)).toBe(true);
    expect(newsletterProvidersOf(copy, FIXTURES)).toEqual([POSTAL, KIOSK]);
    // The menu lists it, but a setting is missing: the form can't send with it.
    const { kioskPage: _, ...without } = signup.properties;
    expect(newsletterProvidersOf({ ...signup, properties: without }, FIXTURES)).toEqual([POSTAL]);
    // It has the settings, but its menu doesn't list the provider.
    expect(
      newsletterProvidersOf({ ...signup, properties: { ...signup.properties, provider: SIGNUP.properties.provider } }, FIXTURES)
    ).toEqual([]);
    // Foundation's Signup form as it ships lists none yet.
    expect(newsletterProvidersOf(SIGNUP, FIXTURES)).toEqual([]);
  });

  it('takes one up only where the form’s code imports the newsletter runtime, and its component for a provider’s own form', () => {
    const without = (...imports: string[]) => ({ ...signup, source: imports.reduce((src, line) => src.replace(line, ''), signup.source!) });
    // An older form, or a copy of one, has nowhere to send a sign-up, whatever its menu and settings say.
    expect(newsletterProvidersOf(without(NEWSLETTER_IMPORT, NEWSLETTER_FORM_IMPORT), FIXTURES)).toEqual([]);
    expect(newsletterProvidersOf(without(NEWSLETTER_IMPORT), FIXTURES)).toEqual([]);
    // One that posts to its provider needs no component to show the provider's form.
    expect(newsletterProvidersOf(without(NEWSLETTER_FORM_IMPORT), FIXTURES)).toEqual([POSTAL]);
    expect(problem({ provider: 'kiosk', kioskPage: 'https://acme.kiosk.example/join' }, without(NEWSLETTER_FORM_IMPORT))).toBe(
      NEWSLETTER_WORDS.unsupported('Kiosk')
    );
    expect(problem({ provider: 'postal', postalUsername: 'acme' }, without(NEWSLETTER_IMPORT))).toBe(
      NEWSLETTER_WORDS.unsupported('Postal')
    );
  });

  it('never takes one up on a contact form, even a copy whose menu was written to list it', () => {
    const contact = offering(CONTACT);
    expect(newsletterProvidersOf(contact, FIXTURES)).toEqual([]);
    const props = { provider: 'postal', postalUsername: 'acme', fields: EMAIL_ONLY };
    expect(problem(props, contact)).toBe(NEWSLETTER_WORDS.contact('Postal'));
    expect(problem(props, contact)).toMatch(/Postal takes newsletter sign-ups, not messages, so a contact form can’t send with it/);
    expect(connected(props, contact)).toBe(false);
    expect(submission(props, contact)).toBeUndefined();
    // Its settings are sorted as for a service the form doesn't know: every one shows.
    expect(formServiceSetup(contact, props, STATIC, FIXTURES)).toBeUndefined();
    // A contact form is one by its own ID, whatever its provenance says.
    expect(newsletterProvidersOf({ ...contact, provenance: { componentId: 'block.signup' } }, FIXTURES)).toEqual([]);
    // A copy of the contact form made unique is still a contact form.
    const copy = { ...contact, id: 'project.contact', componentId: 'project.contact', provenance: { componentId: 'contact.form' } };
    expect(newsletterProvidersOf(copy, FIXTURES)).toEqual([]);
    expect(problem(props, copy)).toBe(NEWSLETTER_WORDS.contact('Postal'));
  });

  it('never counts a form service’s setting bound from outside as connected', () => {
    expect(formConnected(CONTACT, { provider: 'web3forms', accessKey: { $prop: 'key' } }, STATIC)).toBe(false);
    expect(formConnected(CONTACT, { provider: 'web3forms', accessKey: 'abc123' }, STATIC)).toBe(true);
    expect(formConnected(CONTACT, { provider: 'netlify', formName: { $prop: 'name' } }, STATIC)).toBe(false);
    // The built-in handler connects by where the site runs, so its form's name bound from outside changes nothing.
    const menu = CONTACT.properties.provider as EnumProp;
    const builtin: ComponentDefinition = {
      ...CONTACT,
      source: [BUILTIN_IMPORT, BUILTIN_SERVICE_SOURCE, BUILTIN_SITE_KEY_SOURCE, BUILTIN_SPEC_SOURCE].join('\n'),
      properties: { ...CONTACT.properties, provider: { ...menu, options: [...menu.options, { value: 'builtin', label: 'Built-in' }] } }
    };
    expect(formConnected(builtin, { provider: 'builtin', formName: { $prop: 'name' } }, { deployTarget: 'node' })).toBe(true);
    expect(formConnected(builtin, { provider: 'builtin', formName: { $prop: 'name' } }, STATIC)).toBe(false);
  });

  it('says a Signup form whose menu or settings don’t take the provider can’t send with it', () => {
    expect(problem({ provider: 'kiosk', kioskPage: 'https://acme.kiosk.example/join' }, SIGNUP)).toBe(
      NEWSLETTER_WORDS.unsupported('Kiosk')
    );
  });
});

describe('a Signup form posting to its newsletter provider', () => {
  it('says which setting is missing or can’t work, until the provider’s address can be made from them', () => {
    expect(problem({ provider: 'postal' })).toBe('Add your Postal username.');
    expect(problem({ provider: 'postal', postalUsername: '   ' })).toBe('Add your Postal username.');
    expect(problem({ provider: 'postal', postalUsername: 'not a name' })).toBe(POSTAL.settings[0].invalid);
    // Not text at all: written by hand.
    expect(problem({ provider: 'postal', postalUsername: 42 })).toBe(POSTAL.settings[0].invalid);
    expect(problem({ provider: 'postal', postalUsername: 'acme', postalTag: 'two words' })).toBe('A tag is one word.');
    expect(problem({ provider: 'postal', postalUsername: 'acme' })).toBeUndefined();
    expect(connected({ provider: 'postal' })).toBe(false);
    expect(connected({ provider: 'postal', postalUsername: 'acme' })).toBe(true);
  });

  it('sends the email address and name under the provider’s names, with its hidden inputs, and never claims a sign-up it can’t see', () => {
    expect(submission({ provider: 'postal', postalUsername: 'https://postal.example/subscribe/Acme/', fields: NAMED })).toEqual({
      provider: 'postal',
      mode: 'native-post',
      action: 'https://postal.example/subscribe/acme',
      fields: { email: { key: 'email', as: 'EMAIL' }, name: { key: 'name', as: 'FNAME' } },
      hidden: { embed: '1', b_acme: '' },
      confirmsDelivery: false
    });
    // With no name field, only the address goes; a tag adds its own input.
    expect(submission({ provider: 'postal', postalUsername: 'acme', postalTag: 'spring' })).toMatchObject({
      fields: { email: { key: 'email', as: 'EMAIL' } },
      hidden: { embed: '1', b_acme: '', tag: 'spring' }
    });
    expect(submission({ provider: 'postal', postalUsername: 'acme' })).not.toHaveProperty('fields.name');
    // A form service's form has no newsletter submission.
    expect(submission({ provider: 'endpoint', endpoint: 'https://formspree.io/f/abc' })).toBeUndefined();
  });

  it('reads the visitor’s address from the form’s first Email field, whatever it is called', () => {
    const fields = [
      { id: 'item-0', label: 'Name', name: 'name', type: 'text' },
      { id: 'item-1', label: 'Your address', name: 'contact', type: 'email' },
      { id: 'item-2', label: 'Work address', name: 'email', type: 'email' }
    ];
    expect(submission({ provider: 'postal', postalUsername: 'acme', fields })).toMatchObject({
      fields: { email: { key: 'contact', as: 'EMAIL' } }
    });
  });

  it('sends only to the provider’s own https address, written out in full, and says when the page can tell it took a sign-up', () => {
    const courier = offering(SIGNUP, EDGES.providers);
    expect(newsletterSubmission(courier, { provider: 'courier', courierList: 'acme' }, EDGES)).toEqual({
      provider: 'courier',
      mode: 'fetch',
      action: 'https://api.courier.example/lists/acme',
      fields: { email: { key: 'email', as: 'email' } },
      hidden: {},
      confirmsDelivery: true
    });
    const loose = (looseEmbed: string) => formConnectionProblem(courier, { provider: 'loose', looseEmbed }, STATIC, EDGES);
    expect(loose('https:loose.example/form')).toBeUndefined();
    expect(newsletterSubmission(courier, { provider: 'loose', looseEmbed: 'https:loose.example/form' }, EDGES)).toEqual({
      provider: 'loose',
      mode: 'provider-form',
      form: { kind: 'embed', url: 'https://loose.example/form', data: { list: 'main' } },
      confirmsDelivery: false
    });
    // Not https, a name and password in it, a subdomain the provider didn't name, or another site altogether.
    for (const address of [
      'http://loose.example/form',
      'https://me:secret@loose.example/form',
      'https://me@loose.example/form',
      'https://www.loose.example/form',
      'https://loose.example.evil.example/form',
      '/api/subscribe'
    ])
      expect(loose(address)).toBe(NEWSLETTER_WORDS.unresolved('Loose'));
    // An action made off the provider's hosts is refused the same way.
    const stray = newsletterRegistry([{ ...COURIER, action: (v) => `https://api.courier.example.evil.example/lists/${v.courierList}` }]);
    expect(formConnectionProblem(courier, { provider: 'courier', courierList: 'acme' }, STATIC, stray)).toBe(
      NEWSLETTER_WORDS.unresolved('Courier')
    );
  });

  it('says so when the form has no Email field for the provider to sign visitors up by', () => {
    const fields = [{ id: 'item-0', label: 'Name', name: 'name', type: 'text' }];
    expect(problem({ provider: 'postal', postalUsername: 'acme', fields })).toBe(NEWSLETTER_WORDS.email('Postal'));
    expect(connected({ provider: 'postal', postalUsername: 'acme', fields })).toBe(false);
    expect(formServiceSetup(signup, { provider: 'postal', postalUsername: 'acme', fields }, STATIC, FIXTURES)?.prop).toBe('fields');
  });

  it('leaves a setting bound from outside to where the form is placed', () => {
    expect(problem({ provider: 'postal', postalUsername: { $prop: 'list' } })).toBeUndefined();
    expect(connected({ provider: 'postal', postalUsername: { $prop: 'list' } })).toBe(false);
    expect(problem({ provider: 'postal', postalUsername: 'acme', fields: { $prop: 'fields' } })).toBeUndefined();
    // A bound setting doesn't hide another that can't work.
    expect(problem({ provider: 'postal', postalUsername: { $prop: 'list' }, postalTag: 'two words' })).toBe('A tag is one word.');
  });

  it('refuses a field of the form sent under a name the provider reads as one of its own', () => {
    const extra = (name: string, type = 'text') => [...NAMED, { id: 'item-9', label: 'Extra', name, type }];
    // A provider's name for the email address that another field's key is too: Courier reads "email" as the address.
    const address = [{ id: 'item-1', label: 'Address', name: 'address', type: 'email' }];
    const courier = (fields: unknown[]) => newsletterFieldNames(COURIER.fields, {}, fields as never);
    expect(courier(address)).toEqual({ email: 0, sent: ['email'] });
    expect(courier([...address, { id: 'item-2', label: 'Email', name: 'email', type: 'text' }]).clash).toBe('email');
    expect(
      newsletterFieldNames({ email: 'email', name: 'fname' }, {}, [...NAMED, { id: 'item-9', label: 'First', name: 'fname', type: 'text' }])
        .clash
    ).toBe('fname');
    // Its hidden inputs, "embed" and the one its username names, each also a field's.
    expect(problem({ provider: 'postal', postalUsername: 'acme', fields: extra('embed') })).toBe(NEWSLETTER_WORDS.clash('Postal', 'embed'));
    expect(submission({ provider: 'postal', postalUsername: 'acme', fields: extra('embed') })).toBeUndefined();
    expect(problem({ provider: 'postal', postalUsername: 'acme', fields: extra('b_acme') })).toBe(
      NEWSLETTER_WORDS.clash('Postal', 'b_acme')
    );
    expect(formServiceSetup(signup, { provider: 'postal', postalUsername: 'acme', fields: extra('embed') }, STATIC, FIXTURES)?.prop).toBe(
      'fields'
    );
    // A second Email field keeps its own key, which no name of the provider's is.
    expect(problem({ provider: 'postal', postalUsername: 'acme', fields: extra('work-email', 'email') })).toBeUndefined();
    // A field sent as "name" that is the Email field itself stays the email address.
    const named = [{ id: 'item-1', label: 'Name', name: 'name', type: 'email' }];
    expect(submission({ provider: 'postal', postalUsername: 'acme', fields: named })).toMatchObject({
      fields: { email: { key: 'name', as: 'EMAIL' } }
    });
    expect(newsletterFieldNames({ email: 'EMAIL', name: 'FNAME' }, {}, named)).toEqual({ email: 0, sent: ['EMAIL'] });
  });

  it('says beside each setting what is wrong with its text, not only the first', () => {
    const setup = (props: Record<string, unknown>) =>
      formServiceSetup(signup, { provider: 'postal', ...props }, STATIC, FIXTURES)?.newsletter;
    expect(setup({ postalUsername: 'not a name', postalTag: 'two words' })?.errors).toEqual({
      postalUsername: POSTAL.settings[0].invalid,
      postalTag: POSTAL.settings[1].invalid
    });
    // An empty setting is said in the problems above, not beside it; a bound one is known only where the form is placed.
    expect(setup({ postalTag: 'two words' })?.errors).toEqual({ postalTag: POSTAL.settings[1].invalid });
    expect(setup({ postalUsername: { $prop: 'list' }, postalTag: 'tag' })?.errors).toEqual({});
    // Text that reads, but makes no address of the provider's, is said at the setting the problem leads to.
    expect(
      formServiceSetup(signup, { provider: 'kiosk', kioskPage: 'https://evil.example/join' }, STATIC, FIXTURES)?.newsletter?.errors
    ).toEqual({
      kioskPage: NEWSLETTER_WORDS.unresolved('Kiosk')
    });
  });

  it('leads to the setting that can’t work', () => {
    const setup = formServiceSetup(signup, { provider: 'postal', postalUsername: 'acme', postalTag: 'two words' }, STATIC, FIXTURES);
    expect([setup?.prop, setup?.problem]).toEqual(['postalTag', 'A tag is one word.']);
  });

  it('shows only the chosen provider’s settings, with its setup words, and none of Turnstile’s', () => {
    expect(formServiceSetup(signup, { provider: 'postal' }, STATIC, FIXTURES)).toEqual({
      prop: 'postalUsername',
      // The provider's own page answers the visitor: the form's own words after sending, its page after sending and its
      // name in the site's analytics do nothing either.
      hidden: ['endpoint', 'accessKey', 'kioskPage', 'turnstileSiteKey', 'formName', 'successMessage', 'errorMessage', 'redirect'],
      setup: POSTAL.setup,
      links: POSTAL.links,
      problem: 'Add your Postal username.',
      newsletter: {
        provider: 'postal',
        mode: 'native-post',
        props: ['postalUsername', 'postalTag'],
        errors: {},
        note: NEWSLETTER_NOTES['native-post']('Postal')
      }
    });
    // A form service chosen hides every provider's settings, keeping what they hold for a switch back.
    expect(formServiceSetup(signup, { provider: 'endpoint' }, STATIC, FIXTURES)?.hidden).toEqual(
      expect.arrayContaining(['postalUsername', 'postalTag', 'kioskPage'])
    );
    // A provider takes no Turnstile token, so a site key can't stop the form either.
    const keyed = { provider: 'postal', postalUsername: 'acme', turnstileSiteKey: 'not a key at all, much too long to be one' };
    expect(turnstileOn(signup, keyed)).toBe(false);
    expect(turnstileProblem(signup, keyed)).toBeUndefined();
  });
});

describe('a Signup form handing over to its newsletter provider’s own form', () => {
  it('connects by the provider’s form alone, whatever the Signup form’s own fields', () => {
    const clashing = [...EMAIL_ONLY, { id: 'item-2', label: 'Email', name: 'email', type: 'text' }];
    const props = { provider: 'kiosk', kioskPage: 'https://acme.kiosk.example/join', fields: clashing };
    expect(problem(props)).toBeUndefined();
    expect(submission(props)).toEqual({
      provider: 'kiosk',
      mode: 'provider-form',
      form: { kind: 'hosted', url: 'https://acme.kiosk.example/join' },
      confirmsDelivery: false
    });
    // Its fields are never sent, so their clash doesn't stop it.
    expect(formUnsendable(signup, props, STATIC, FIXTURES)).toBeUndefined();
    expect(formUnsendable(signup, { ...props, provider: 'postal', postalUsername: 'acme' }, STATIC, FIXTURES)).toBe(
      'two of its fields are sent under the same name'
    );
    expect(problem({ provider: 'kiosk', kioskPage: 'https://acme.kiosk.example/join', fields: [] })).toBeUndefined();
    // A form whose code isn't the theme's, and which doesn't offer the provider, still has its fields checked.
    const custom = { ...SIGNUP, source: '' };
    expect(formUnsendable(custom, { provider: 'kiosk', fields: clashing }, STATIC, FIXTURES)).toBe(
      'two of its fields are sent under the same name'
    );
  });

  it('says how the provider’s form takes the sign-up, and hides the form’s own fields, words and button where they do nothing', () => {
    const hosted = formServiceSetup(signup, { provider: 'kiosk', kioskPage: 'https://acme.kiosk.example/join' }, STATIC, FIXTURES);
    expect(hosted?.newsletter?.note).toBe(NEWSLETTER_NOTES.hosted('Kiosk'));
    expect(hosted?.hidden).toEqual(expect.arrayContaining(['fields', 'formName', 'successMessage', 'errorMessage', 'redirect']));
    // A link to the provider's page takes the form's button words; its embedded form takes the button's place too.
    expect(hosted?.hidden).not.toContain('submitLabel');
    expect(hosted?.hidden).not.toContain('privacyNotice');
    const embeds = newsletterRegistry([{ ...LOOSE, hosts: ['embeds.loose.example'] }]);
    const embedding = offering(SIGNUP, embeds.providers);
    const embedded = formServiceSetup(embedding, { provider: 'loose', looseEmbed: 'https://embeds.loose.example/f/1' }, STATIC, embeds);
    expect(embedded?.newsletter?.note).toBe(NEWSLETTER_NOTES.embed('Loose'));
    expect(embedded?.hidden).toEqual(expect.arrayContaining(['fields', 'submitLabel']));
    // Until its settings make a form, it can't say which.
    expect(formServiceSetup(signup, { provider: 'kiosk' }, STATIC, FIXTURES)?.newsletter?.note).toBe(
      NEWSLETTER_NOTES['provider-form']('Kiosk')
    );
    // One the page sends itself and whose answer it reads keeps every setting and says nothing of the analytics.
    const courier = offering(SIGNUP, EDGES.providers);
    const confirmed = formServiceSetup(courier, { provider: 'courier', courierList: 'acme' }, STATIC, EDGES);
    expect(confirmed?.newsletter?.note).toBeUndefined();
    expect(confirmed?.hidden).not.toEqual(expect.arrayContaining(['formName']));
    const unconfirmed = newsletterRegistry([
      { ...COURIER, id: 'parcel', settings: [{ ...COURIER.settings[0], prop: 'parcelList' }], confirmsDelivery: false }
    ]);
    expect(
      formServiceSetup(offering(SIGNUP, unconfirmed.providers), { provider: 'parcel', parcelList: 'acme' }, STATIC, unconfirmed)?.newsletter
        ?.note
    ).toBe(NEWSLETTER_NOTES.unconfirmed('Courier'));
  });

  it('refuses an address on any host but the provider’s, a lookalike included', () => {
    // *.kiosk.example is its subdomains: not Kiosk's own site, a name with an empty part, or anywhere like it.
    for (const kioskPage of [
      'https://kiosk.example.evil.example/join',
      'https://evilkiosk.example/join',
      'https://kiosk.example/join',
      'https://.kiosk.example/join'
    ]) {
      expect(problem({ provider: 'kiosk', kioskPage })).toBe(NEWSLETTER_WORDS.unresolved('Kiosk'));
      expect(submission({ provider: 'kiosk', kioskPage })).toBeUndefined();
      expect(formServiceSetup(signup, { provider: 'kiosk', kioskPage }, STATIC, FIXTURES)?.prop).toBe('kioskPage');
    }
    expect(problem({ provider: 'kiosk', kioskPage: 'kiosk.example/join' })).toBe(KIOSK.settings[0].invalid);
    expect(formUnsendable(signup, { provider: 'kiosk' }, STATIC, FIXTURES)).toBe('it is not connected to a form service yet');
  });
});

/** A business site with a Signup form (offering the fixtures) on its home page, sending to Postal's "acme" list. */
function site() {
  let state = createStarterState('business', 'Studio', false);
  const home: OwnerRef = { kind: 'page', id: state.site.homePageId };
  const r = applyOperations(state, [{ type: 'node.insert', owner: home, parentId: null, componentId: 'block.signup' } as EditOperation]);
  state = r.state;
  const nodeId = r.results[0].nodeId as string;
  const node = state.pages[home.id].nodes[nodeId] as InstanceNode;
  // Foundation's form as a version offering the fixtures would be: its menu lists them, and it has their settings.
  state.components[node.definitionId] = offering(state.components[node.definitionId]);
  node.props = { ...node.props, provider: 'postal', postalUsername: 'acme' };
  return { state, home, nodeId, definitionId: node.definitionId };
}

describe('where a Signup form sends its sign-ups', () => {
  it('counts every provider’s settings as deciding it, whichever is chosen', () => {
    const { state, definitionId } = site();
    expect([...formDestinationProps(state, FIXTURES).get(definitionId)!].sort()).toEqual(
      ['accessKey', 'endpoint', 'formName', 'kioskPage', 'postalTag', 'postalUsername', 'provider'].sort()
    );
  });

  it('never lets a live session’s guest change it, or place a form sending anywhere the host didn’t', () => {
    const { state, home, nodeId } = site();
    const guest = (ops: EditOperation[]) => guestDestinationChange(state, applyOperations(state, ops).state, undefined, FIXTURES);
    const set = (prop: string, value: unknown) => ({ type: 'instance.setProp', owner: home, nodeId, prop, value }) as EditOperation;
    expect(guest([set('postalUsername', 'mallory')])).toMatch(/Only the host can change where/);
    expect(guest([set('postalTag', 'spring')])).toMatch(/Only the host can change where/);
    // Another provider's setting, while it isn't chosen, as much as the chosen one's.
    expect(guest([set('kioskPage', 'https://mallory.kiosk.example/join')])).toMatch(/Only the host can change where/);
    expect(guest([set('provider', 'kiosk'), set('kioskPage', 'https://mallory.kiosk.example/join')])).toMatch(
      /Only the host can change where/
    );
    const place = (props: Record<string, unknown>) =>
      ({
        type: 'node.insert',
        owner: home,
        parentId: null,
        componentId: 'block.signup',
        props: { provider: 'postal', ...props }
      }) as EditOperation;
    expect(guest([place({ postalUsername: 'mallory' })])).toMatch(/Only the host can change where/);
    // A new form may send only where the host already sends.
    expect(guest([place({ postalUsername: 'acme' })])).toBeNull();
    // What the guest may change: the form's copy.
    expect(guest([set('heading', 'Join the list')])).toBeNull();
  });

  it('shows the assistant’s change of service as the provider and every setting it reads, once', () => {
    const { state, home, nodeId } = site();
    const before = structuredClone(state);
    Object.assign((before.pages[home.id].nodes[nodeId] as InstanceNode).props, {
      provider: 'endpoint',
      endpoint: 'https://formspree.io/f/abc',
      postalUsername: ''
    });
    const after = structuredClone(before);
    Object.assign((after.pages[home.id].nodes[nodeId] as InstanceNode).props, {
      provider: 'postal',
      endpoint: '',
      postalUsername: 'acme',
      postalTag: 'spring'
    });
    const forms = formRoutingPrompt(formRoutingChanges(before, after, FIXTURES)).forms;
    expect(forms).toHaveLength(1);
    expect(forms[0].rows.slice(0, 2)).toEqual([
      { label: 'Form service', before: FORM_PROVIDERS[0][1], after: 'Postal' },
      { label: 'Sends to', before: 'https://formspree.io/f/abc (Form endpoint URL)', after: 'acme (Postal username), spring (Postal tag)' }
    ]);
    // The provider's own settings are in the rows above; the endpoint it no longer reads has its own.
    expect(forms[0].rows.slice(2).map((r) => r.label)).toEqual(['Form endpoint URL, a setting this service doesn’t use']);
    // A change the rows above can't show, as they read the same either way, has a row of its own.
    const tagged = structuredClone(after);
    (tagged.pages[home.id].nodes[nodeId] as InstanceNode).props.postalTag = '';
    const retagged = structuredClone(tagged);
    (retagged.pages[home.id].nodes[nodeId] as InstanceNode).props.postalTag = 'Not set';
    const [same] = formRoutingPrompt(formRoutingChanges(tagged, retagged, FIXTURES)).forms;
    expect(same.rows[1].before).toBe(same.rows[1].after);
    expect(same.rows.slice(2)).toEqual([{ label: 'Postal tag', before: 'Not set', after: 'Not set, read from a different place' }]);
  });

  it('never takes a setting from a collection’s entry', () => {
    const state = applyOperations(createStarterState('business', 'Studio', false), [
      { type: 'collection.create', collectionId: 'posts' },
      { type: 'entry.create', collectionId: 'posts', entryId: 'en_one', title: 'One', draft: false, excerpt: 'mallory' }
    ] as EditOperation[]).state;
    const layout: OwnerRef = { kind: 'template', id: 'posts' };
    const r = applyOperations(state, [
      { type: 'node.insert', owner: layout, parentId: null, componentId: 'block.signup' } as EditOperation
    ]);
    // Written by hand: the form reads its Postal username from each entry.
    const hand = structuredClone(r.state);
    const nodeId = r.results[0].nodeId as string;
    const node = hand.collections.posts.settings.template!.nodes[nodeId] as InstanceNode;
    hand.components[node.definitionId] = offering(hand.components[node.definitionId]);
    node.props = { ...node.props, provider: 'postal', postalUsername: { $entry: 'excerpt' } };
    const destinations = (registry = FIXTURES) =>
      collectionSourceProblems(hand, undefined, formDestinationLookup(hand, registry)).filter((p) => p.destination);
    expect(destinations().map((p) => [p.nodeId, p.message])).toEqual([
      [nodeId, expect.stringMatching(/takes where it sends what visitors write \(“Postal username”\) from the entry's “Excerpt”/)]
    ]);
    // Unregistered, the same setting is only text.
    expect(destinations(NEWSLETTER_PROVIDERS)).toEqual([]);
  });
});

describe('Project health’s finding for a Signup form that can’t sign visitors up', () => {
  it('names the provider and the setting to fix, on a page and in the footer’s newsletter sign-up', () => {
    const { state, home, nodeId } = site();
    (state.pages[home.id].nodes[nodeId] as InstanceNode).props.postalUsername = 'not a name';
    const footer: OwnerRef = { kind: 'shell', id: 'footer' };
    const shell = state.site.shell.footer;
    const withFooter = applyOperations(
      state,
      footerNewsletterOps(state, footer, shell.nodes[shell.rootIds[0]] as InstanceNode, true)
    ).state;
    const footerSignup = footerNewsletter(
      withFooter,
      footer,
      withFooter.site.shell.footer.nodes[shell.rootIds[0]] as InstanceNode
    )!.childId!;
    (withFooter.site.shell.footer.nodes[footerSignup] as InstanceNode).props.provider = 'kiosk';
    const signups = new Set([nodeId, footerSignup]);
    const found = (s: ProjectState) =>
      websiteFormProblems(s, { newsletters: FIXTURES }).filter((d) => d.code === 'FORM_UNCONNECTED' && signups.has(d.nodeId ?? ''));
    expect(found(withFooter).map((d) => [d.owner?.kind, d.nodeId, d.message])).toEqual([
      [
        'page',
        nodeId,
        `${state.pages[home.id].title}: the signup form is not connected to Postal, so visitors cannot sign up. ${POSTAL.settings[0].invalid}`
      ],
      [
        'shell',
        footerSignup,
        'Footer: the signup form is not connected to Kiosk, so visitors cannot sign up. Add the address of your Kiosk sign-up page.'
      ]
    ]);
    // Set up, neither is found.
    (withFooter.pages[home.id].nodes[nodeId] as InstanceNode).props.postalUsername = 'acme';
    (withFooter.site.shell.footer.nodes[footerSignup] as InstanceNode).props.kioskPage = 'https://acme.kiosk.example/join';
    expect(found(withFooter)).toEqual([]);
  });

  it('names the provider the form starts with, and passes over a placement whose settings were written unreadably', () => {
    const { state, home, nodeId, definitionId } = site();
    const def = state.components[definitionId];
    state.components[definitionId] = {
      ...def,
      properties: { ...def.properties, provider: { ...(def.properties.provider as EnumProp), default: 'kiosk' } }
    };
    const node = state.pages[home.id].nodes[nodeId] as InstanceNode;
    expect(formConnectionDiagnostic(state, home, 'Home', { ...node, props: {} }, state.site, FIXTURES)?.message).toBe(
      'Home: the signup form is not connected to Kiosk, so visitors cannot sign up. Add the address of your Kiosk sign-up page.'
    );
    const unreadable = { ...node, props: null } as unknown as InstanceNode;
    expect(() => formConnectionDiagnostic(state, home, 'Home', unreadable, state.site, FIXTURES)).not.toThrow();
    expect(formConnectionDiagnostic(state, home, 'Home', unreadable, state.site, FIXTURES)).toBeUndefined();
  });

  it('says a contact form can’t send with a newsletter provider in the words of a form service', () => {
    const { state, home } = site();
    const r = applyOperations(state, [
      { type: 'node.insert', owner: home, parentId: null, componentId: 'contact.form', props: { provider: 'endpoint' } } as EditOperation
    ]);
    const nodeId = r.results[0].nodeId as string;
    const next = r.state;
    const node = next.pages[home.id].nodes[nodeId] as InstanceNode;
    next.components[node.definitionId] = offering(next.components[node.definitionId]);
    node.props = { ...node.props, provider: 'postal', postalUsername: 'acme' };
    expect(formConnectionDiagnostic(next, home, 'Home', node, next.site, FIXTURES)?.message).toBe(
      `Home: the contact form is not connected to a form service, so visitors cannot send it. ${NEWSLETTER_WORDS.contact('Postal')}`
    );
  });
});
