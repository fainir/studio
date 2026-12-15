/**
 * The assistant's tools in their own modules (#5716): agent/tools.ts is what everything else imports, and none of the
 * modules behind it loads it back. What each kind of run is offered, by name and in order, for one site.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { toolsForRun } from '@agent/tools';
import { atLaunch } from './static-imports';

const TOOLS = 'src/agent/tools.ts';

/** The modules beside tools.ts that it loads or takes a type from. */
const behind = [...new Set([...readFileSync(TOOLS, 'utf8').matchAll(/from '\.\/([\w-]+)'/g)].map((m) => `src/agent/${m[1]}.ts`))];

describe('the modules behind agent/tools.ts', () => {
  it('never load it back', () => {
    expect(behind).toContain('src/agent/tool-args.ts');
    expect(behind).toContain('src/agent/run-tools.ts');
    expect(behind.filter((f) => atLaunch(f).files.includes(TOOLS))).toEqual([]);
  });
});

describe('what a run is offered', () => {
  const state = createStarterState('business', 'Test', false);
  const home = state.pages[state.site.homePageId];
  const offered = (opts: Partial<Parameters<typeof toolsForRun>[0]>, contextWindowTokens = 400_000) => {
    const run = toolsForRun({
      state,
      selection: null,
      capabilities: { toolCalling: 'native', contextWindowTokens },
      codeEnabled: false,
      definitionOps: false,
      ...opts
    });
    return `${run.mode}: ${run.tools.map((t) => t.name).join(' ')}`;
  };
  const selection = { owner: { kind: 'page' as const, id: home.id }, nodeId: home.rootIds[0] };

  it('is the same tools in the same order, with a large window and a small one', () => {
    const runs = {
      site: {},
      question: { ask: true },
      page: { page: { route: home.route } },
      selection: { selection },
      component: { task: 'component' as const }
    };
    expect(Object.fromEntries(Object.entries(runs).map(([name, opts]) => [name, [offered(opts), offered(opts, 12_288)]])))
      .toMatchInlineSnapshot(`
      {
        "component": [
          "general: upsert_managed_component read_project read_page inspect_element search_components read_component search_assets apply_operations inspect_layout inspect_component validate_project audit_seo audit_performance request_clarification",
          "general: upsert_managed_component read_project read_page search_components read_component search_assets apply_operations inspect_component validate_project request_clarification",
        ],
        "page": [
          "page: upsert_page_with_sections update_page_seo read_project read_page inspect_element search_components read_component search_assets apply_operations inspect_layout validate_project audit_seo audit_performance request_clarification",
          "page: upsert_page_with_sections update_page_seo read_project read_page inspect_element search_components read_component search_assets apply_operations inspect_layout validate_project audit_seo request_clarification",
        ],
        "question": [
          "ask: read_project read_page inspect_element read_component search_components search_assets search_site_content audit_seo audit_performance validate_project inspect_layout locate_field request_clarification",
          "ask: read_project read_page inspect_element read_component search_components search_assets search_site_content audit_seo audit_performance validate_project inspect_layout locate_field request_clarification",
        ],
        "selection": [
          "selection: update_selected_props style_selected_element request_wider_scope read_project read_page inspect_element search_components read_component search_assets apply_operations inspect_layout inspect_component validate_project audit_seo audit_performance request_clarification",
          "selection: update_selected_props style_selected_element request_wider_scope search_assets request_clarification",
        ],
        "site": [
          "site: upsert_page_with_sections update_site_brand update_page_seo update_site_seo upsert_managed_component define_collection connect_collection_list read_layout edit_collection_layout upsert_collection_entry list_collection_entries read_collection_entry read_project read_page inspect_element search_components read_component search_assets apply_operations inspect_layout inspect_component validate_project audit_seo audit_performance request_clarification",
          "site: upsert_page_with_sections read_project read_page inspect_element search_components read_component search_assets inspect_layout validate_project request_clarification",
        ],
      }
    `);
  });
});
