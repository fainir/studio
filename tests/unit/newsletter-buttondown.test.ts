/**
 * The Buttondown connection (#5792), the app's own `buttondown` provider: what a Signup form reads from a username or a
 * pasted embed-subscribe address, what it refuses, and what follows from registering it: the checks, the protections,
 * the website's runtime and the handover.
 */
import { describe, expect, it } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { ComponentDefinition, EnumProp, InstanceNode, OwnerRef, ProjectState } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import {
  FORM_DESTINATIONS,
  FORM_PROVIDERS,
  NEWSLETTER_IMPORT,
  NEWSLETTER_PROVIDERS,
  NEWSLETTER_RUNTIME_FILE,
  formConnectionProblem,
  formProviders,
  formServiceSetup,
  newsletterSubmission
} from '@shared/form-contract';
import { formDestinationProps } from '@engine/form-destinations';
import { guestDestinationChange } from '@engine/guest-edits';
import { unkeptProp } from '@shared/draft-copies';
import { checkEditBatch } from '@shared/live/capabilities';
import { applyOperations } from '@pipeline/apply';
import { websiteFormProblems } from '@pipeline/validate';
import { RUNTIME_DIR, generateLibrary } from '@generator/index';
import { projectHandover } from '../../src/main/handover';
import { allTrees } from '@engine/tree';

const ADDRESS = 'https://buttondown.com/api/emails/embed-subscribe/';

/** A business site whose Signup form, as a version offering Buttondown would be, is placed on Home. */
function site(buttondownUsername: string) {
  let state: ProjectState = createStarterState('business', 'Studio', false);
  const home: OwnerRef = { kind: 'page', id: state.site.homePageId };
  const r = applyOperations(state, [{ type: 'node.insert', owner: home, parentId: null, componentId: 'block.signup' } as EditOperation]);
  state = r.state;
  const nodeId = r.results[0].nodeId as string;
  const node = state.pages[home.id].nodes[nodeId] as InstanceNode;
  const def = state.components[node.definitionId];
  const menu = def.properties.provider as EnumProp;
  const offering: ComponentDefinition = {
    ...def,
    source: `${NEWSLETTER_IMPORT}\n${def.source}`,
    properties: {
      ...def.properties,
      provider: { ...menu, options: [...menu.options, { value: 'buttondown', label: 'Buttondown' }] },
      buttondownUsername: { type: 'string', label: 'Buttondown username', default: '' }
    }
  };
  state.components[node.definitionId] = offering;
  node.props = { ...node.props, provider: 'buttondown', buttondownUsername };
  return { state, home, nodeId, def: offering, node };
}

const submission = (typed: string) => {
  const { def, node } = site(typed);
  return newsletterSubmission(def, node.props as Record<string, unknown>);
};

describe('the Buttondown connection', () => {
  it('is offered to the Signup form alone', () => {
    expect(formProviders('block.signup')).toContainEqual(['buttondown', 'Buttondown']);
    for (const other of ['contact.form', 'hero.banner']) expect(formProviders(other)).toEqual(FORM_PROVIDERS);
  });

  it('takes a username or the pasted embed-subscribe address, and posts the email address there with embed=1', () => {
    for (const typed of ['harbour', '  harbour ', `${ADDRESS}harbour`, `${ADDRESS}harbour/`])
      expect(submission(typed), typed).toMatchObject({
        mode: 'native-post',
        action: `${ADDRESS}harbour`,
        fields: { email: { as: 'email' } },
        hidden: { embed: '1' },
        confirmsDelivery: false
      });
    for (const typed of ['The_Harbour-2', `${ADDRESS}The_Harbour-2`])
      expect(submission(typed), typed).toMatchObject({ action: `${ADDRESS}The_Harbour-2` });
  });

  it('refuses anything else, and says what to paste', () => {
    for (const typed of [
      'two words',
      'harbour.studio',
      'harbour+studio',
      'harbour/extra',
      '../admin',
      '@harbour',
      'javascript:alert(1)',
      `http://buttondown.com/api/emails/embed-subscribe/harbour`,
      'https://evil.example/api/emails/embed-subscribe/harbour',
      'https://buttondown.com.evil.example/api/emails/embed-subscribe/harbour',
      'https://user@buttondown.com/api/emails/embed-subscribe/harbour',
      'https://buttondown.com/harbour',
      `${ADDRESS}`,
      `${ADDRESS}%2e%2e`,
      `${ADDRESS}harbour/../other`,
      `${ADDRESS}harbour?tag=spring`,
      `${ADDRESS}harbour#top`
    ]) {
      const { def, node } = site(typed);
      expect(formConnectionProblem(def, node.props as Record<string, unknown>, {}), typed).toBe(
        NEWSLETTER_PROVIDERS.get('buttondown')!.settings[0].invalid
      );
      expect(submission(typed), typed).toBeUndefined();
    }
    const { def, node } = site('');
    expect(formConnectionProblem(def, node.props as Record<string, unknown>, {})).toBe('Add your Buttondown username.');
  });

  it('is found by the checks before publishing until its username is there', () => {
    const problems = (typed: string) => websiteFormProblems(site(typed).state).map((p) => p.message);
    for (const typed of ['', 'https://evil.example/harbour'])
      expect(problems(typed).join('\n'), typed).toMatch(/not connected to Buttondown, so visitors cannot sign up/);
    expect(problems('harbour').join('\n')).not.toMatch(/Buttondown/);
  });

  it('shows its setup words and a link in the inspector, and no setting a provider’s own page makes useless', () => {
    const { state, def, node } = site('harbour');
    const service = formServiceSetup(def, node.props as Record<string, unknown>, state.site)!;
    expect(service.prop).toBe('buttondownUsername');
    expect(service.links).toEqual([{ name: 'Buttondown', url: 'https://buttondown.com' }]);
    expect(service.setup).toContain('paste the address your Buttondown embed form posts to');
    expect(service.hidden).not.toContain('buttondownUsername');
    expect(service.hidden).toEqual(expect.arrayContaining(['endpoint', 'accessKey', 'successMessage', 'redirect']));
  });

  it('keeps a guest from changing where sign-ups go', () => {
    const { state, home, nodeId, def } = site('harbour');
    expect(FORM_DESTINATIONS).toContain('buttondownUsername');
    expect(formDestinationProps(state).get(def.id)).toContain('buttondownUsername');
    const changed = applyOperations(state, [
      { type: 'instance.setProp', owner: home, nodeId, prop: 'buttondownUsername', value: 'mallory' } as EditOperation
    ]).state;
    expect(guestDestinationChange(state, changed)).toMatch(/Only the host can change where/);
    expect(
      checkEditBatch('collaborator', {
        operations: [{ type: 'instance.setProp', owner: home, nodeId, prop: 'buttondownUsername', value: 'mallory' }]
      })
    ).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    // Nor is it kept with a draft copy of a form's settings.
    expect(unkeptProp('buttondownUsername')).toBe(true);
  });

  it('writes the website’s destination, a plain POST the page never reports as delivered', async () => {
    const { state } = site('harbour');
    // The module the exported site holds, not the editor preview's, which posts nothing.
    const source = generateLibrary(state).get(`${RUNTIME_DIR}/${NEWSLETTER_RUNTIME_FILE}`)!;
    const runtime = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(source)}`);
    const to = runtime.newsletterDestination('buttondown', { buttondownUsername: 'harbour' });
    expect(to).toMatchObject({ action: `${ADDRESS}harbour`, names: { email: 'email' }, hidden: { embed: '1' } });
    expect(runtime.newsletterPost(to)).toEqual({ method: 'POST', action: `${ADDRESS}harbour` });
    expect(runtime.newsletterNames(to, ['address'], ['email'])).toEqual(['email']);
    expect(runtime.newsletterReports(to, { ok: true, type: 'basic' })).toBe(false);
  });

  it('is listed in the handover by its host, without the username', () => {
    const { state } = site('harbour-list');
    const trees = [...allTrees(state)].map(({ owner, tree }) => ({ tree, label: owner.kind }));
    const text = projectHandover(state, trees);
    expect(text).toContain('Buttondown newsletter sign-ups, posted to `buttondown.com`');
    expect(text).not.toContain('harbour-list');
    const unset = site('').state;
    const listed = projectHandover(
      unset,
      [...allTrees(unset)].map(({ owner, tree }) => ({ tree, label: owner.kind }))
    );
    expect(listed).toContain('Buttondown newsletter sign-ups (not set up yet)');
  });
});
